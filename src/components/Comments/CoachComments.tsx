import './Comments.css';

/** What a client sees of their coach's comments (on a session, on a day of eating): read-only. */
export function CoachComments({ comments, label = 'From your coach', className = '' }: {
  comments: { id: string; text: string; authorName: string; createdAt: number }[];
  label?: string;
  className?: string;
}) {
  if (comments.length === 0) return null;
  return (
    <section className={`sess-comments ${className}`.trim()} aria-label={label}>
      <span className="sess-comments__label">{label}</span>
      {comments.map(c => (
        <div key={c.id} className="sess-comment">
          <span className="sess-comment__meta">
            {c.authorName} · {new Date(c.createdAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}
          </span>
          <p className="sess-comment__text">{c.text}</p>
        </div>
      ))}
    </section>
  );
}
