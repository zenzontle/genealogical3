import { useEffect, useRef } from 'react';
import { CircleAlert, Info, TriangleAlert, X } from 'lucide-react';
import type { HealthFix, HealthIssue, HealthSeverity } from '../lib/treeHealth';

const groups: {
  severity: HealthSeverity;
  title: string;
  /** The summary's words for one issue and for several. */
  count: [string, string];
  Icon: typeof Info;
}[] = [
  { severity: 'conflict', title: 'Conflicts', count: ['conflict', 'conflicts'], Icon: CircleAlert },
  { severity: 'unlikely', title: 'Unlikely', count: ['unlikely', 'unlikely'], Icon: TriangleAlert },
  { severity: 'incomplete', title: 'To tidy up', count: ['to tidy up', 'to tidy up'], Icon: Info },
];
const fixLabel = (fix: HealthFix) => (fix.kind === 'mark-deceased' ? 'Mark deceased' : 'Fix');

export function TreeHealthPanel({
  issues,
  onShow,
  onFix,
  onClose,
}: {
  issues: HealthIssue[];
  onShow: (issue: HealthIssue) => void;
  onFix: (fix: HealthFix) => void;
  onClose: () => void;
}) {
  const panelRef = useRef<HTMLElement>(null);
  useEffect(() => {
    // Scrolling could shift the canvas sideways while the details panel slides away.
    panelRef.current?.focus({ preventScroll: true });
  }, []);
  // A fix usually resolves its issue, removing the focused button with it. Keep keyboard
  // users in the list by focusing the issue that took its place.
  const actedOn = useRef<number | null>(null);
  useEffect(() => {
    const index = actedOn.current;
    actedOn.current = null;
    const panel = panelRef.current;
    if (index === null || !panel || panel.contains(document.activeElement)) return;
    const items = panel.querySelectorAll('li');
    const next = items[Math.min(index, items.length - 1)]?.querySelector('button');
    (next ?? panel).focus({ preventScroll: true });
  });
  const act = (issue: HealthIssue, action: () => void) => {
    actedOn.current = issues.indexOf(issue);
    action();
  };
  const summary = groups
    .map(({ severity, count: [one, many] }) => {
      const count = issues.filter((issue) => issue.severity === severity).length;
      return count ? `${count} ${count === 1 ? one : many}` : '';
    })
    .filter(Boolean);
  return (
    <section
      id="tree-check"
      className="tree-check"
      ref={panelRef}
      tabIndex={-1}
      aria-labelledby="tree-check-title"
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return;
        // Keep the editor's Escape handler from also clearing the selection.
        event.preventDefault();
        onClose();
      }}
    >
      <div className="tree-check-header">
        <div>
          <h2 id="tree-check-title">Tree check</h2>
          <p className="tiny" role="status">
            {summary.length ? summary.join(' · ') : 'No problems found.'}
          </p>
        </div>
        <button
          type="button"
          className="icon-button"
          aria-label="Close tree check"
          onClick={onClose}
        >
          <X size={18} />
        </button>
      </div>
      {issues.length === 0 ? (
        <p className="tree-check-empty">
          Dates, parents and partners look consistent, and everyone is named and connected.
        </p>
      ) : (
        <div className="tree-check-groups">
          {groups.map(({ severity, title, Icon }) => {
            const group = issues.filter((issue) => issue.severity === severity);
            if (!group.length) return null;
            return (
              <section key={severity} className={`tree-check-group is-${severity}`}>
                <h3>
                  <Icon size={14} aria-hidden="true" /> {title} <span>{group.length}</span>
                </h3>
                <ul>
                  {group.map((issue) => (
                    <li key={issue.id}>
                      <p>{issue.message}</p>
                      {issue.hint && <p className="tiny">{issue.hint}</p>}
                      <div className="tree-check-actions">
                        <button
                          type="button"
                          className="button subtle"
                          onClick={() => act(issue, () => onShow(issue))}
                        >
                          {issue.relationId ? 'Open connection' : 'Show'}
                        </button>
                        {issue.fix && (
                          <button
                            type="button"
                            className="button subtle"
                            onClick={() => act(issue, () => onFix(issue.fix!))}
                          >
                            {fixLabel(issue.fix)}
                          </button>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
        </div>
      )}
    </section>
  );
}
