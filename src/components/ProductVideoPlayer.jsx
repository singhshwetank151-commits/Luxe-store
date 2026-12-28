import { useCallback, useEffect, useRef, useState } from 'react';
import { Play, RotateCw } from 'lucide-react';
import './ProductVideoPlayer.css';

export function ProductVideoPlayer({
  src,
  poster,
  active = false,
  className = '',
  title = 'Product video',
}) {
  const videoRef = useRef(null);
  const [needsTapToPlay, setNeedsTapToPlay] = useState(false);
  const [hasLoadError, setHasLoadError] = useState(false);
  const [retryCount, setRetryCount] = useState(0);

  const attemptPlay = useCallback(
    async (forceReload = false) => {
      const el = videoRef.current;
      if (!el || !active) return;

      el.defaultMuted = true;
      el.muted = true;
      el.setAttribute('muted', '');
      el.setAttribute('playsinline', '');
      el.setAttribute('webkit-playsinline', '');

      if (forceReload || el.error || el.networkState === 3) {
        try {
          el.load();
        } catch {
          // ignore load errors
        }
      }

      try {
        const playPromise = el.play();
        if (playPromise && typeof playPromise.then === 'function') {
          await playPromise;
        }
        setNeedsTapToPlay(false);
        setHasLoadError(false);
      } catch {
        setNeedsTapToPlay(true);
      }
    },
    [active]
  );

  useEffect(() => {
    setHasLoadError(false);
    setNeedsTapToPlay(false);
    if (!active) return undefined;

    const timer = window.setTimeout(() => {
      attemptPlay(false);
    }, 60);
    return () => window.clearTimeout(timer);
  }, [active, src, retryCount, attemptPlay]);

  if (!active) {
    return (
      <div className="pvp-shell is-idle">
        {poster ? (
          <img
            src={poster}
            alt=""
            className={`pvp-poster ${className}`}
            draggable={false}
            loading="lazy"
          />
        ) : (
          <div className={`pvp-placeholder ${className}`} aria-hidden="true" />
        )}
      </div>
    );
  }

  return (
    <div className="pvp-shell is-active">
      <video
        ref={videoRef}
        key={`${src}:${retryCount}`}
        src={src}
        poster={poster || undefined}
        controls
        autoPlay
        muted
        loop
        playsInline
        preload="auto"
        aria-label={title}
        className={className}
        onLoadedData={() => {
          setHasLoadError(false);
          if (videoRef.current?.paused) {
            attemptPlay(false);
          }
        }}
        onPlaying={() => {
          setHasLoadError(false);
          setNeedsTapToPlay(false);
        }}
        onError={() => {
          setHasLoadError(true);
          setNeedsTapToPlay(true);
        }}
      />

      {(needsTapToPlay || hasLoadError) && (
        <button
          type="button"
          className="pvp-overlay-btn"
          aria-label={hasLoadError ? 'Retry loading video' : 'Play product video'}
          onClick={(e) => {
            e.stopPropagation();
            if (hasLoadError) {
              setHasLoadError(false);
              setNeedsTapToPlay(false);
              setRetryCount((c) => c + 1);
            } else {
              attemptPlay(true);
            }
          }}
        >
          {hasLoadError ? <RotateCw size={15} strokeWidth={1.7} /> : <Play size={15} strokeWidth={1.7} />}
          <span>{hasLoadError ? 'Tap to retry video' : 'Tap to play video'}</span>
        </button>
      )}
    </div>
  );
}
