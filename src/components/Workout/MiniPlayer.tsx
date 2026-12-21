import { extractYouTubeId } from '../../lib/youtube';
import './Workout.css';

/** A YouTube video docked at the bottom of a workout or session; nothing for a URL that is not YouTube. */
export function MiniPlayer({ url, onClose }: { url: string; onClose: () => void }) {
  const videoId = extractYouTubeId(url);
  if (!videoId) return null;
  return (
    <div className="mini-player">
      <div className="mini-player__video">
        <iframe
          src={`https://www.youtube-nocookie.com/embed/${videoId}?autoplay=1&rel=0&modestbranding=1`}
          title="Exercise video"
          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
          allowFullScreen
        />
      </div>
      <button className="mini-player__close" onClick={onClose} aria-label="Close video">
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true">
          <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
        </svg>
      </button>
    </div>
  );
}
