(() => {
  'use strict';

  if (window.__XGifInjectLoaded) return;
  window.__XGifInjectLoaded = true;

  const MAX_TWEETS = 500;
  const MAX_POSTERS = 1000;

  /** @type {Map<string, { tweetId: string, screenName: string, quotedTweetId: string | null, media: Array<object> }>} */
  const tweetCache = new Map();
  /** @type {Map<string, string>} */
  const quoteLinkCache = new Map();
  /** @type {Map<string, object>} */
  const posterCache = new Map();
  /** @type {WeakMap<XMLHttpRequest, string>} */
  const xhrUrlMap = new WeakMap();
  /** @type {WeakMap<XMLHttpRequest, Function>} */
  const xhrListenerMap = new WeakMap();

  function lruSet(map, key, value, maxSize) {
    if (!key) return;
    if (map.has(key)) {
      map.delete(key);
    }
    map.set(key, value);
    if (map.size > maxSize) {
      const oldest = map.keys().next().value;
      if (oldest !== undefined) map.delete(oldest);
    }
  }

  function lruGet(map, key) {
    if (!key || !map.has(key)) return null;
    const val = map.get(key);
    map.delete(key);
    map.set(key, val);
    return val;
  }

  /**
   * Normalize a twimg poster URL into stable matching keys.
   * Examples:
   *  - https://pbs.twimg.com/tweet_video_thumb/AbCdEf.jpg?format=jpg&name=small
   *    -> ["tweet_video_thumb/AbCdEf", "gif:AbCdEf"]
   *  - https://pbs.twimg.com/ext_tw_video_thumb/18999999/pu/img/XyZ123.jpg
   *    -> ["ext_tw_video_thumb/18999999/pu/img/XyZ123", "id:18999999"]
   */
  function extractPosterKeys(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') return [];
    const keys = [];
    try {
      const u = new URL(rawUrl, window.location.origin);
      const cleanPath = u.pathname.replace(/^\/+/, '').replace(/\.[a-z0-9]{2,5}$/i, '');
      if (cleanPath) keys.push(cleanPath);

      const thumbIdMatch = cleanPath.match(/(?:ext_tw_video_thumb|amplify_video_thumb)\/(\d+)/i);
      if (thumbIdMatch) keys.push('id:' + thumbIdMatch[1]);

      const gifMatch = cleanPath.match(/tweet_video_thumb\/([^/]+)$/i);
      if (gifMatch) keys.push('gif:' + gifMatch[1]);
    } catch (_) {
      // ignore invalid URL
    }
    return keys;
  }

  function isMp4Url(url) {
    return typeof url === 'string' &&
      /^https:\/\/video\.twimg\.com\/[^?#]+\.mp4(?:[?#]|$)/i.test(url) &&
      !/\/(?:pl|seg|segments)\/|\/init\.mp4(?:[?#]|$)/i.test(url.split(/[?#]/)[0]);
  }

  function pickMp4Variants(videoInfo, mediaType) {
    const rawVariants = Array.isArray(videoInfo && videoInfo.variants) ? videoInfo.variants : [];
    const mp4s = rawVariants
      .filter((v) => v && isMp4Url(v.url))
      .map((v) => ({
        url: String(v.url),
        bitrate: typeof v.bitrate === 'number' ? v.bitrate : 0,
      }))
      .sort((a, b) => a.bitrate - b.bitrate);

    if (mp4s.length === 0) return { mp4Url: '', gifMp4Url: '', variants: [] };

    const bestMp4Url = mp4s[mp4s.length - 1].url;
    if (mediaType === 'animated_gif' || mp4s.length === 1) {
      return { mp4Url: bestMp4Url, gifMp4Url: bestMp4Url, variants: mp4s };
    }

    // For regular videos being converted to GIF, prefer a balanced mid-resolution MP4 (~480p-720p)
    // to keep download & frame decoding fast without losing clarity.
    let gifMp4Url = bestMp4Url;
    const midCandidates = mp4s.filter((v) => v.bitrate >= 400000 && v.bitrate <= 2500000);
    if (midCandidates.length > 0) {
      gifMp4Url = midCandidates[midCandidates.length - 1].url;
    } else if (mp4s.length >= 2) {
      gifMp4Url = mp4s[Math.floor((mp4s.length - 1) / 2)].url;
    }

    return { mp4Url: bestMp4Url, gifMp4Url, variants: mp4s };
  }

  function extractScreenName(tweetObj) {
    if (!tweetObj || typeof tweetObj !== 'object') return '';
    const userResult =
      tweetObj.core &&
      tweetObj.core.user_results &&
      tweetObj.core.user_results.result;
    if (userResult && typeof userResult === 'object') {
      if (userResult.legacy && typeof userResult.legacy.screen_name === 'string' && userResult.legacy.screen_name) {
        return userResult.legacy.screen_name;
      }
      if (userResult.core && typeof userResult.core.screen_name === 'string' && userResult.core.screen_name) {
        return userResult.core.screen_name;
      }
    }
    if (tweetObj.user && typeof tweetObj.user.screen_name === 'string') {
      return tweetObj.user.screen_name;
    }
    return '';
  }

  function extractMediaIdsFromUrl(rawUrl) {
    const keys = [];
    if (!rawUrl || typeof rawUrl !== 'string') return keys;
    const gifMatch = rawUrl.match(/\/tweet_video\/([^.?/#]+)/i);
    if (gifMatch) keys.push('gif:' + gifMatch[1]);
    const vidMatch = rawUrl.match(/\/(?:ext_tw_video|amplify_video)\/(\d+)/i);
    if (vidMatch) keys.push('id:' + vidMatch[1]);
    return keys;
  }

  function collectCandidateIdentityKeys(item) {
    const keys = new Set();
    if (!item || typeof item !== 'object') return keys;
    if (Array.isArray(item.posterKeys)) {
      for (const k of item.posterKeys) keys.add(k);
    } else if (item.posterUrl) {
      for (const k of extractPosterKeys(item.posterUrl)) keys.add(k);
    }
    if (item.idStr) keys.add('id:' + item.idStr);
    for (const k of extractMediaIdsFromUrl(item.mp4Url || '')) keys.add(k);
    return keys;
  }

  function hasPosterConflict(item, posterKeys) {
    if (!posterKeys || posterKeys.length === 0) return false;
    const itemKeys = collectCandidateIdentityKeys(item);
    if (itemKeys.size === 0) return true;
    for (let i = 0; i < posterKeys.length; i++) {
      if (itemKeys.has(posterKeys[i])) return false;
    }
    return true;
  }

  function parseMediaItem(m, allIndex, videoIndex, tweetId, screenName) {
    if (!m || typeof m !== 'object') return null;
    const type = m.type || '';
    if (type !== 'animated_gif' && type !== 'video') return null;

    const { mp4Url, gifMp4Url, variants } = pickMp4Variants(m.video_info, type);
    const posterUrl = m.media_url_https || m.media_url || '';
    const idStr = m.id_str ? String(m.id_str) : (m.id ? String(m.id) : '');
    const mediaKey = m.media_key ? String(m.media_key) : '';

    return {
      tweetId: tweetId || '',
      screenName: screenName || '',
      type,
      mediaKey,
      idStr,
      posterUrl,
      posterKeys: extractPosterKeys(posterUrl),
      mp4Url,
      gifMp4Url,
      hasMp4: Boolean(mp4Url),
      variants,
      allIndex,
      videoIndex,
    };
  }

  function sameMedia(a, b) {
    if (!a || !b) return false;
    if (a.mediaKey && b.mediaKey && a.mediaKey !== b.mediaKey) return false;
    if (a.idStr && b.idStr && a.idStr !== b.idStr) return false;
    if ((a.mediaKey && a.mediaKey === b.mediaKey) || (a.idStr && a.idStr === b.idStr)) return true;
    const keys = collectCandidateIdentityKeys(a);
    return [...collectCandidateIdentityKeys(b)].some((key) => keys.has(key));
  }

  // 仅按媒体身份补齐字段。取最新链接，保留同一媒体已知的更高清晰度。
  function mergeMediaSlot(previous, next) {
    if (!sameMedia(previous, next)) return next;
    const byBitrate = new Map(previous.variants.map((v) => [v.bitrate, v]));
    for (const variant of next.variants) byBitrate.set(variant.bitrate, variant);
    const variants = [...byBitrate.values()];
    const posterUrl = next.posterUrl || previous.posterUrl;
    return {
      ...next,
      mediaKey: next.mediaKey || previous.mediaKey,
      idStr: next.idStr || previous.idStr,
      posterUrl,
      posterKeys: extractPosterKeys(posterUrl),
      ...pickMp4Variants({ variants }, next.type),
      hasMp4: variants.length > 0,
    };
  }

  function posterIndexKeys(item) {
    return item.idStr ? [...item.posterKeys, 'id:' + item.idStr] : item.posterKeys;
  }

  function ingestTweetObject(obj) {
    if (!obj || typeof obj !== 'object') return;

    const legacy = obj.legacy && typeof obj.legacy === 'object' ? obj.legacy : null;
    const tweetId = obj.rest_id
      ? String(obj.rest_id)
      : (legacy && legacy.id_str ? String(legacy.id_str) : '');

    if (!tweetId || !legacy) return;

    const quotedTweetId =
      (legacy.quoted_status_id_str ? String(legacy.quoted_status_id_str) : '') ||
      (obj.quoted_status_result &&
      obj.quoted_status_result.result &&
      (obj.quoted_status_result.result.rest_id ||
        (obj.quoted_status_result.result.tweet && obj.quoted_status_result.result.tweet.rest_id))
        ? String(
            obj.quoted_status_result.result.rest_id ||
              obj.quoted_status_result.result.tweet.rest_id
          )
        : '') ||
      null;

    // Always record outer tweet -> quotedTweetId even when the outer tweet is text-only (no media)
    if (quotedTweetId) {
      lruSet(quoteLinkCache, tweetId, quotedTweetId, MAX_TWEETS);
    }

    const extended = legacy.extended_entities?.media;
    const rawMedia = Array.isArray(extended) && extended.length ? extended : legacy.entities?.media;
    if (!Array.isArray(rawMedia) || !rawMedia.length) return;

    const screenName = extractScreenName(obj);

    // Preserve EVERY video/animated_gif slot and original videoIndex (including HLS-only items without MP4)
    const parsedVideos = [];
    let vIdx = 0;
    for (let i = 0; i < rawMedia.length; i++) {
      const item = parseMediaItem(rawMedia[i], i, vIdx, tweetId, screenName);
      if (item) {
        parsedVideos.push(item);
        vIdx++;
      }
    }

    if (parsedVideos.length > 0) {
      const existing = lruGet(tweetCache, tweetId);
      const mergedScreenName = screenName || (existing && existing.screenName) || '';
      const mergedQuotedId = quotedTweetId || (existing && existing.quotedTweetId) || null;
      const previous = existing?.media || [];
      // 缩略响应不可改变原始槽位，也不可将不相关媒体的 URL 拼到新条目中。
      const partial = previous.length > parsedVideos.length;
      const slots = partial ? previous : parsedVideos;
      const finalMedia = slots.map((slot) => {
        const old = partial ? slot : previous.find((item) => sameMedia(item, slot));
        const next = partial ? parsedVideos.find((item) => sameMedia(item, slot)) : slot;
        const item = next ? mergeMediaSlot(old, next) : slot;
        return {
          ...item,
          allIndex: slot.allIndex,
          videoIndex: slot.videoIndex,
          screenName: item.screenName || mergedScreenName,
        };
      });

      for (const item of previous) {
        for (const key of posterIndexKeys(item)) {
          if (posterCache.get(key) === item) posterCache.delete(key);
        }
      }
      for (const item of finalMedia) {
        for (const key of posterIndexKeys(item)) lruSet(posterCache, key, item, MAX_POSTERS);
      }

      lruSet(
        tweetCache,
        tweetId,
        {
          tweetId,
          screenName: mergedScreenName,
          quotedTweetId: mergedQuotedId,
          totalMediaCount: Math.max(rawMedia.length, (existing && existing.totalMediaCount) || 0),
          media: finalMedia,
        },
        MAX_TWEETS
      );
    }
  }

  function extractFromGraphQL(root) {
    if (!root || typeof root !== 'object') return;
    const stack = [root];
    const visited = new WeakSet();
    let steps = 0;
    const MAX_STEPS = 40000;

    while (stack.length > 0 && steps < MAX_STEPS) {
      steps++;
      const cur = stack.pop();
      if (!cur || typeof cur !== 'object' || visited.has(cur)) continue;
      visited.add(cur);

      if (Array.isArray(cur)) {
        for (let i = cur.length - 1; i >= 0; i--) {
          const v = cur[i];
          if (v && typeof v === 'object') stack.push(v);
        }
        continue;
      }

      if ((cur.rest_id || (cur.legacy && cur.legacy.id_str)) && cur.legacy) {
        ingestTweetObject(cur);
      }

      const keys = Object.keys(cur);
      for (let i = keys.length - 1; i >= 0; i--) {
        const val = cur[keys[i]];
        if (val && typeof val === 'object') {
          stack.push(val);
        }
      }
    }
  }

  function isGraphQLUrl(url) {
    if (typeof url !== 'string' || !url) return false;
    try {
      const u = new URL(url, window.location.origin);
      return u.origin === window.location.origin && u.pathname.startsWith('/i/api/graphql/');
    } catch (_) {
      return false;
    }
  }

  function getFetchUrl(input) {
    if (typeof input === 'string') return input;
    if (input instanceof URL) return input.href;
    if (input && typeof input.url === 'string') return input.url;
    return '';
  }

  // Hook window.fetch
  const origFetch = window.fetch;
  if (typeof origFetch === 'function') {
    window.fetch = function xGifPatchedFetch(input, init) {
      const url = getFetchUrl(input);
      const promise = origFetch.apply(this, arguments);
      if (isGraphQLUrl(url)) {
        promise
          .then((res) => {
            if (!res || !res.ok) return;
            const ct = res.headers && res.headers.get ? res.headers.get('content-type') || '' : '';
            if (ct && !ct.includes('json')) return;
            res
              .clone()
              .json()
              .then(extractFromGraphQL)
              .catch(() => {});
          })
          .catch(() => {});
      }
      return promise;
    };
  }

  // Hook XMLHttpRequest (safe for XHR instance reuse via loadend cleanup)
  const origXhrOpen = XMLHttpRequest.prototype.open;
  const origXhrSend = XMLHttpRequest.prototype.send;
  if (typeof origXhrOpen === 'function' && typeof origXhrSend === 'function') {
    function detachXhrListener(xhr) {
      const prev = xhrListenerMap.get(xhr);
      if (prev) {
        try {
          xhr.removeEventListener('loadend', prev);
        } catch (_) {}
        xhrListenerMap.delete(xhr);
      }
    }

    XMLHttpRequest.prototype.open = function xGifPatchedOpen(method, url) {
      detachXhrListener(this);
      try {
        xhrUrlMap.set(this, typeof url === 'string' ? url : String(url || ''));
      } catch (_) {}
      return origXhrOpen.apply(this, arguments);
    };

    XMLHttpRequest.prototype.send = function xGifPatchedSend() {
      detachXhrListener(this);
      const url = xhrUrlMap.get(this) || '';
      if (isGraphQLUrl(url)) {
        const onLoadEnd = function () {
          detachXhrListener(this);
          try {
            if (this.status < 200 || this.status >= 300) return;
            if (this.responseType === 'json' && this.response) {
              extractFromGraphQL(this.response);
            } else if ((this.responseType === '' || this.responseType === 'text') && this.responseText) {
              extractFromGraphQL(JSON.parse(this.responseText));
            }
          } catch (_) {}
        };
        xhrListenerMap.set(this, onLoadEnd);
        this.addEventListener('loadend', onLoadEnd);
      }
      return origXhrSend.apply(this, arguments);
    };
  }

  // Level 3: React Fiber single-player direct probe
  function getReactFiber(el) {
    if (!el || typeof el !== 'object') return null;
    const keys = Object.keys(el);
    for (let i = 0; i < keys.length; i++) {
      if (keys[i].startsWith('__reactFiber$')) return el[keys[i]];
    }
    return null;
  }

  function extractFromSingleMediaProps(obj, fallbackTweetId, fallbackScreenName) {
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;

    if (obj.video_info && Array.isArray(obj.video_info.variants)) {
      const type = obj.type || (String(obj.media_key || '').startsWith('16_') ? 'animated_gif' : 'video');
      const parsed = parseMediaItem({ ...obj, type }, -1, -1, fallbackTweetId, fallbackScreenName);
      if (parsed && parsed.hasMp4) {
        return parsed;
      }
    }

    if (obj.source && typeof obj.source === 'object') {
      const srcUrl = obj.source.url || obj.source.src || '';
      if (isMp4Url(srcUrl)) {
        const posterUrl = obj.poster || obj.media_url_https || '';
        return {
          tweetId: fallbackTweetId || '',
          screenName: fallbackScreenName || '',
          type: srcUrl.includes('/tweet_video/') ? 'animated_gif' : 'video',
          mediaKey: obj.media_key ? String(obj.media_key) : '',
          idStr: obj.id_str ? String(obj.id_str) : '',
          posterUrl,
          posterKeys: extractPosterKeys(posterUrl),
          mp4Url: srcUrl,
          gifMp4Url: srcUrl,
          hasMp4: true,
          variants: [{ url: srcUrl, bitrate: 0 }],
        };
      }
    }

    return null;
  }

  function probeReactFiber(probeId, query) {
    if (!probeId) return null;
    let el = null;
    try {
      el = document.querySelector(`[data-xgif-probe-id="${CSS.escape(probeId)}"]`);
    } catch (_) {
      return null;
    }
    if (!el) return null;

    let fiber = getReactFiber(el);
    if (!fiber) return null;

    let directMatch = null;
    let discoveredScreenName = '';
    let discoveredTweetId = '';

    for (let depth = 0; depth < 18 && fiber; depth++, fiber = fiber.return) {
      const props = fiber.memoizedProps;
      if (!props || typeof props !== 'object') continue;

      // Capture tweet metadata if encountered on ancestor fiber (also feeds cache for matching)
      const tweetCandidate = props.tweet || props.focalTweet || props.status || null;
      if (tweetCandidate && typeof tweetCandidate === 'object') {
        if (!discoveredTweetId && (tweetCandidate.id_str || tweetCandidate.rest_id)) {
          discoveredTweetId = String(tweetCandidate.id_str || tweetCandidate.rest_id);
        }
        if (!discoveredScreenName) {
          discoveredScreenName =
            extractScreenName(tweetCandidate) ||
            (tweetCandidate.user && tweetCandidate.user.screen_name) ||
            '';
        }
        if (tweetCandidate.legacy) {
          ingestTweetObject(tweetCandidate);
        } else if (tweetCandidate.extended_entities && Array.isArray(tweetCandidate.extended_entities.media)) {
          ingestTweetObject({
            rest_id: tweetCandidate.id_str || tweetCandidate.rest_id,
            legacy: tweetCandidate,
            user: tweetCandidate.user,
          });
        }
      }

      if (!directMatch) {
        const singleCandidates = [
          props,
          props.media,
          props.mediaEntity,
          props.video,
          props.playerState,
          props.source && typeof props.source === 'object' ? { source: props.source } : null,
        ];
        for (let i = 0; i < singleCandidates.length; i++) {
          const hit = extractFromSingleMediaProps(
            singleCandidates[i],
            query.tweetId || discoveredTweetId,
            discoveredScreenName
          );
          if (hit) {
            directMatch = hit;
            break;
          }
        }
      }

      if (directMatch && discoveredScreenName) break;
    }

    if (directMatch) {
      if (!directMatch.screenName && discoveredScreenName) {
        directMatch.screenName = discoveredScreenName;
      }
      if (!directMatch.tweetId && (query.tweetId || discoveredTweetId)) {
        directMatch.tweetId = query.tweetId || discoveredTweetId;
      }
      return directMatch;
    }

    return discoveredScreenName || discoveredTweetId
      ? { _metaOnly: true, screenName: discoveredScreenName, tweetId: discoveredTweetId }
      : null;
  }

  function matchMediaFromEntry(entry, posterKeys, mediaIndex, videoIndex, videoCount) {
    if (!entry || !Array.isArray(entry.media) || entry.media.length === 0) return null;

    const hasPoster = Array.isArray(posterKeys) && posterKeys.length > 0;
    const hasMediaIndex = typeof mediaIndex === 'number' && Number.isInteger(mediaIndex) && mediaIndex >= 0;
    const hasVideoIndex = typeof videoIndex === 'number' && Number.isInteger(videoIndex) && videoIndex >= 0;

    // Priority 1: exact poster key match
    if (hasPoster) {
      for (let i = 0; i < entry.media.length; i++) {
        const m = entry.media[i];
        const mKeys = collectCandidateIdentityKeys(m);
        for (let j = 0; j < posterKeys.length; j++) {
          if (mKeys.has(posterKeys[j])) {
            // Exact identity match found: return it only if it has MP4 (never silently jump to another slot!)
            return m.hasMp4 ? m : null;
          }
        }
      }
    }

    // Priority 2: lightbox 0-based media index across all media items (must not conflict with poster)
    if (hasMediaIndex) {
      const byAll = entry.media.find((m) => m.allIndex === mediaIndex);
      if (!byAll) return null;
      if (hasPoster && hasPosterConflict(byAll, posterKeys)) return null;
      return byAll.hasMp4 ? byAll : null;
    }

    // Priority 3: exact original videoIndex (preserving HLS-only placeholders; must not conflict with poster)
    if (hasVideoIndex) {
      // A carousel may only mount the visible slide. Its DOM index is not a tweet index.
      if (videoCount !== entry.media.length) return null;
      const byVid = entry.media.find((m) => m.videoIndex === videoIndex);
      if (!byVid) return null;
      if (hasPoster && hasPosterConflict(byVid, posterKeys)) return null;
      return byVid.hasMp4 ? byVid : null;
    }

    // Single-item fallback ONLY when no explicit index/poster was provided AND tweet strictly has 1 video
    if (!hasPoster && !hasMediaIndex && !hasVideoIndex && entry.media.length === 1) {
      return entry.media[0].hasMp4 ? entry.media[0] : null;
    }

    return null;
  }

  function resolveMediaQuery(query) {
    const posterKeys = extractPosterKeys(query.poster || '');
    if (!posterKeys.length) posterKeys.push(...extractMediaIdsFromUrl(query.directSrc));

    // Step 1: React Fiber direct single-player read (rejected if it conflicts with known poster identity)
    const fiberResult = probeReactFiber(query.probeId, query);
    const fiberScreenName = fiberResult && fiberResult.screenName ? fiberResult.screenName : '';
    const effectiveTweetId = query.tweetId || (fiberResult && fiberResult.tweetId) || '';

    const outerEntry = lruGet(tweetCache, effectiveTweetId);
    const entry = query.isQuoted
      ? lruGet(tweetCache, outerEntry?.quotedTweetId || lruGet(quoteLinkCache, effectiveTweetId))
      : outerEntry;
    // In the lightbox a reused player may still expose props for the previous slide.
    const indexed = Number.isInteger(query.mediaIndex)
      ? entry?.media.find((item) => item.allIndex === query.mediaIndex)
      : null;
    if (
      fiberResult?.mp4Url &&
      !hasPosterConflict(fiberResult, posterKeys) &&
      (!indexed || posterKeys.length || sameMedia(indexed, fiberResult)) &&
      (!query.isQuoted || posterKeys.length || entry?.media.some((item) => sameMedia(item, fiberResult)))
    ) {
      if (!fiberResult.screenName && entry?.screenName) fiberResult.screenName = entry.screenName;
      if (query.isQuoted && entry) fiberResult.tweetId = entry.tweetId;
      const cached = entry?.media.find((item) => sameMedia(item, fiberResult));
      if (cached && cached.hasMp4) {
        return mergeMediaSlot(cached, fiberResult);
      }
      for (const key of posterKeys) {
        const byPoster = lruGet(posterCache, key);
        if (byPoster?.hasMp4 && sameMedia(byPoster, fiberResult)) {
          return mergeMediaSlot(byPoster, fiberResult);
        }
      }
      return fiberResult;
    }

    // Step 2: Direct poster lookup in GraphQL cache (handles Quote Tweets, cards, and missing tweetId)
    for (let i = 0; i < posterKeys.length; i++) {
      const hit = lruGet(posterCache, posterKeys[i]);
      if (hit) {
        // Exact poster match found: if it lacks MP4 (e.g. HLS-only), stop immediately instead of guessing another video
        if (!hit.hasMp4 || !hit.mp4Url) return null;
        return {
          ...hit,
          screenName: hit.screenName || fiberScreenName || '',
        };
      }
    }

    // Never use an outer tweet as a fallback for a missing quoted tweet.
    const matched = matchMediaFromEntry(entry, posterKeys, query.mediaIndex, query.videoIndex, query.videoCount);
    if (!matched?.mp4Url) return null;
    return {
      ...matched,
      screenName: matched.screenName || entry.screenName || fiberScreenName || '',
    };
  }

  function sanitizeQueryMessage(raw) {
    if (!raw || typeof raw !== 'object') return null;
    if (raw.source !== 'x-gif-content' || raw.type !== 'QUERY_MEDIA') return null;
    if (typeof raw.reqId !== 'string' || !raw.reqId || raw.reqId.length > 128) return null;

    const toSafeIndex = (v) =>
      typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < 100 ? v : null;

    return {
      reqId: raw.reqId,
      tweetId: typeof raw.tweetId === 'string' && /^\d{1,32}$/.test(raw.tweetId) ? raw.tweetId : '',
      isQuoted: Boolean(raw.isQuoted),
      poster: typeof raw.poster === 'string' && raw.poster.length <= 2048 ? raw.poster : '',
      mediaIndex: toSafeIndex(raw.mediaIndex),
      videoIndex: toSafeIndex(raw.videoIndex),
      videoCount: toSafeIndex(raw.videoCount),
      directSrc: isMp4Url(raw.directSrc) ? raw.directSrc : '',
      probeId: typeof raw.probeId === 'string' && raw.probeId.length <= 128 ? raw.probeId : '',
    };
  }

  window.addEventListener('message', (event) => {
    if (event.source !== window || event.origin !== window.location.origin) return;
    const msg = sanitizeQueryMessage(event.data);
    if (!msg) return;

    let data = null;
    try {
      data = resolveMediaQuery(msg);
    } catch (_) {
      data = null;
    }

    const payload = data && data.mp4Url
      ? {
          mp4Url: data.mp4Url,
          gifMp4Url: data.gifMp4Url || data.mp4Url,
          type: data.type || 'video',
          mediaKey: data.mediaKey || '',
          idStr: data.idStr || '',
          tweetId: data.tweetId || msg.tweetId || '',
          screenName: data.screenName || '',
        }
      : null;

    window.postMessage(
      {
        source: 'x-gif-inject',
        type: 'QUERY_MEDIA_RESULT',
        reqId: msg.reqId,
        ok: Boolean(payload && payload.mp4Url),
        data: payload,
      },
      window.location.origin
    );
  });
})();
