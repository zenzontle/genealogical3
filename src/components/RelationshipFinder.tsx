import { useId } from 'react';
import { commonAncestorId, describeKinshipPath, type KinshipResult } from '../lib/kinship';
import type { Person } from '../lib/model';
import { displayName } from '../lib/personNames';

const lowerFirst = (label: string) => label.charAt(0).toLowerCase() + label.slice(1);
const possessive = (name: string) => `${name}’s`;

/** How the selected person is related to anyone else in the tree. */
export function RelationshipFinder({
  person,
  other,
  people,
  kinship,
  reverse,
  highlighted,
  onChoose,
}: {
  person: Person;
  other: Person | null;
  people: Person[];
  /** The selected person relative to `other`. */
  kinship?: KinshipResult;
  /** `other` relative to the selected person. */
  reverse?: KinshipResult;
  /** Whether the first path is highlighted on the canvas. */
  highlighted: boolean;
  onChoose: (id: string | null) => void;
}) {
  const selectId = useId();
  const name = displayName(person);
  const choices = people
    .filter((p) => p.id !== person.id)
    .sort((a, b) => displayName(a).localeCompare(displayName(b)));
  const otherName = displayName(other);
  const primary = kinship?.paths.length ? kinship.primary : null;
  const ancestorId = primary && commonAncestorId(primary);
  const ancestor = ancestorId && people.find((p) => p.id === ancestorId);
  return (
    <div className="relationship-finder">
      <label htmlFor={selectId}>Relationship to</label>
      <select
        id={selectId}
        value={other?.id ?? ''}
        onChange={(event) => onChoose(event.target.value || null)}
      >
        <option value="">Choose person…</option>
        {choices.map((p) => (
          <option key={p.id} value={p.id}>
            {displayName(p)}
          </option>
        ))}
      </select>
      {other && kinship && (
        <div className="relationship-answer" role="status">
          {!primary ? (
            <p className="muted">
              No recorded family path between {name} and {otherName}. Unassigned connections
              don&apos;t count.
            </p>
          ) : (
            <>
              <p>
                {name} is {possessive(otherName)} <strong>{lowerFirst(primary.label)}</strong>
                {ancestor && ancestor.id !== other.id && `, through ${displayName(ancestor)}`}.
              </p>
              {reverse?.paths.length ? (
                <p>
                  {otherName} is {possessive(name)}{' '}
                  <strong>{lowerFirst(reverse.primary.label)}</strong>.
                </p>
              ) : null}
              {kinship.alternatives.length > 0 && (
                <p className="tiny">
                  Also related as{' '}
                  {kinship.alternatives.map((match) => lowerFirst(match.label)).join(', ')}.
                </p>
              )}
              <details className="kinship-summary">
                <summary>
                  {kinship.paths.length === 1 ? 'Show path' : `Show ${kinship.paths.length} paths`}
                </summary>
                <div className="kinship-paths">
                  <p className="tiny">
                    Closest recorded {kinship.paths.length === 1 ? 'path' : 'paths'}.
                    {highlighted && ' The first is highlighted on the canvas.'}
                  </p>
                  <ul>
                    {kinship.paths.map((match, index) => (
                      <li key={index}>{describeKinshipPath(other, match, people)}</li>
                    ))}
                  </ul>
                  {kinship.truncated && (
                    <p className="tiny">
                      Additional shortest paths are not shown. Up to five examples are displayed.
                    </p>
                  )}
                </div>
              </details>
            </>
          )}
        </div>
      )}
    </div>
  );
}
