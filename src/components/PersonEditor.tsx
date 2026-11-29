import { useState } from 'react';
import {
  ArrowDownFromLine,
  ArrowUpFromDot,
  ChevronDown,
  FoldVertical,
  Trash2,
  X,
} from 'lucide-react';
import { DateInput } from './DateInput';
import { HomePersonToggle } from './HomePersonToggle';
import { KinshipSummary } from './KinshipSummary';
import { RelationshipFields } from './RelationshipFields';
import { RelationshipFinder } from './RelationshipFinder';
import { SexIcon } from './SexIcon';
import { partnerKinshipLabel, type KinshipResult } from '../lib/kinship';
import { PortraitUpload } from './PortraitUpload';
import {
  lifeDatesError,
  personLifeStatus,
  relationLabel,
  type LifeDates,
  type Person,
  type Relation,
} from '../lib/model';
import { displayName, setPersonName } from '../lib/personNames';
import type { FocusMode } from '../lib/treeView';

export type ConnectMode = 'parent' | 'child' | 'partner' | null;

export function PersonEditor({
  person,
  home,
  kinship,
  onSetHome,
  dates,
  onDatesChange,
  relations,
  people,
  onChange,
  onPortraitChange,
  onDelete,
  deleteCount = 1,
  onAddRelative,
  onConnectTo,
  onRemoveRelation,
  onUpdateRelation,
  view,
  comparison,
  onCompare,
  onFocus,
  onToggleCollapse,
  onClose,
}: {
  person: Person;
  home: Person | null;
  kinship?: KinshipResult;
  onSetHome: (id: string | null) => void;
  dates: LifeDates;
  onDatesChange: (changes: Partial<LifeDates>) => void;
  relations: Relation[];
  people: Person[];
  onChange: (p: Person) => void;
  onPortraitChange: (portrait: string | null) => void;
  onDelete: () => void;
  deleteCount?: number;
  onAddRelative: (type: Exclude<ConnectMode, null>) => void;
  onConnectTo: (targetId: string, mode: Exclude<ConnectMode, null>) => void;
  onRemoveRelation: (id: string) => void;
  onUpdateRelation: (relation: Relation) => void;
  view: { focus: FocusMode | null; collapsed: boolean; pathShown: boolean };
  /** Another person to relate this one to, and whether that path is on the canvas. */
  comparison: {
    other: Person | null;
    kinship?: KinshipResult;
    reverse?: KinshipResult;
    pathShown: boolean;
  };
  onCompare: (otherId: string | null) => void;
  onFocus: (mode: FocusMode | null) => void;
  onToggleCollapse: () => void;
  onClose: () => void;
}) {
  // Owned here so a choice never carries over to another person or tree.
  const [connectMode, setConnectMode] = useState<ConnectMode>(null);
  const dateError = lifeDatesError(dates);
  const dateErrorId = `date-error-${person.id}`;
  const attached = relations.filter((r) =>
    r.type === 'parent'
      ? r.parentId === person.id || r.childId === person.id
      : r.personA === person.id || r.personB === person.id,
  );
  const otherPerson = (r: Relation) =>
    people.find(
      (p) =>
        p.id ===
        (r.type === 'parent'
          ? r.parentId === person.id
            ? r.childId
            : r.parentId
          : r.personA === person.id
            ? r.personB
            : r.personA),
    );
  const other = (r: Relation) => displayName(otherPerson(r));
  const name = displayName(person);
  const hasChildren = relations.some((r) => r.type === 'parent' && r.parentId === person.id);
  return (
    <div className="editor-content">
      <div className="panel-title">
        <div>
          <p className="eyebrow">PERSON DETAILS</p>
          <h2>{displayName(person)}</h2>
          <KinshipSummary
            person={person}
            home={home}
            people={people}
            kinship={kinship}
            highlighted={view.pathShown}
          />
        </div>
        <div className="panel-title-actions">
          <HomePersonToggle person={person} home={home} onSetHome={onSetHome} />
          <button className="icon-button" aria-label="Close details" onClick={onClose}>
            <X size={19} />
          </button>
        </div>
      </div>
      <div className="view-actions" role="group" aria-label="Show on canvas">
        <button
          type="button"
          className="button subtle"
          aria-pressed={view.focus === 'ancestors'}
          title={`Show only ${name} and their ancestors`}
          onClick={() => onFocus(view.focus === 'ancestors' ? null : 'ancestors')}
        >
          <ArrowUpFromDot size={15} aria-hidden="true" />
          Ancestors
        </button>
        <button
          type="button"
          className="button subtle"
          aria-pressed={view.focus === 'descendants'}
          title={`Show only ${name}, their descendants and their partners`}
          onClick={() => onFocus(view.focus === 'descendants' ? null : 'descendants')}
        >
          <ArrowDownFromLine size={15} aria-hidden="true" />
          Descendants
        </button>
        <button
          type="button"
          className="button subtle"
          aria-pressed={view.collapsed}
          disabled={!hasChildren && !view.collapsed}
          title={
            view.collapsed
              ? `Show ${name}'s descendants again`
              : hasChildren
                ? `Hide ${name}'s descendants on the canvas`
                : 'Add a child to collapse this branch'
          }
          onClick={onToggleCollapse}
        >
          <FoldVertical size={15} aria-hidden="true" />
          Collapse
        </button>
      </div>
      <RelationshipFinder
        person={person}
        other={comparison.other}
        people={people}
        kinship={comparison.kinship}
        reverse={comparison.reverse}
        highlighted={comparison.pathShown}
        onChoose={onCompare}
      />
      <PortraitUpload person={person} onChange={onPortraitChange} />
      <div className="field-grid">
        <label>
          First name
          <input
            autoComplete="given-name"
            value={person.firstName}
            onChange={(e) => onChange(setPersonName(person, 'firstName', e.target.value))}
            placeholder="First name"
          />
        </label>
        <label>
          Last name
          <input
            autoComplete="family-name"
            value={person.lastName}
            onChange={(e) => onChange(setPersonName(person, 'lastName', e.target.value))}
            placeholder="Last name"
          />
        </label>
      </div>
      <label>
        Nickname
        <input
          value={person.nickname}
          onChange={(e) => onChange({ ...person, nickname: e.target.value })}
          placeholder="Nickname"
        />
      </label>
      <label>
        Status
        <select
          value={personLifeStatus(dates)}
          onChange={(event) => {
            const lifeStatus =
              event.target.value === 'living'
                ? 'living'
                : event.target.value === 'deceased'
                  ? 'deceased'
                  : undefined;
            onDatesChange({
              lifeStatus,
              ...(lifeStatus !== 'deceased' ? { died: { precision: 'unknown' as const } } : {}),
            });
          }}
        >
          <option value="">Unknown</option>
          <option value="living">Living</option>
          <option value="deceased">Deceased</option>
        </select>
      </label>
      <div className="field-grid">
        <DateInput
          key={`${person.id}-born`}
          label="Born"
          value={dates.born}
          onChange={(born) => onDatesChange({ born })}
          invalid={!!dateError}
          errorId={dateErrorId}
        />
        {personLifeStatus(dates) === 'deceased' && (
          <DateInput
            key={`${person.id}-died`}
            label="Died"
            value={dates.died}
            onChange={(died) => onDatesChange({ died })}
            invalid={!!dateError}
            errorId={dateErrorId}
          />
        )}
      </div>
      {dateError && (
        <p className="date-error" id={dateErrorId} role="alert">
          {dateError} These date changes haven't been saved. Adjust either field to continue.
        </p>
      )}
      <fieldset className="sex-field">
        <legend>Sex</legend>
        <div className="sex-options">
          {(['male', 'female'] as const).map((sex) => (
            <button
              key={sex}
              className={`sex-${sex}`}
              type="button"
              aria-pressed={person.sex === sex}
              onClick={() => onChange({ ...person, sex: person.sex === sex ? '' : sex })}
            >
              <SexIcon sex={sex} />
              {sex === 'male' ? 'Male' : 'Female'}
            </button>
          ))}
        </div>
        {person.sex === 'other' && (
          <p className="tiny">Other recorded. Choose an option to change it.</p>
        )}
      </fieldset>
      <label>
        Notes
        <textarea
          rows={4}
          value={person.notes}
          onChange={(e) => onChange({ ...person, notes: e.target.value })}
          placeholder="Stories, places, memories…"
        />
      </label>
      <details className="panel-section" key={person.id}>
        <summary className="section-heading">
          <h3>Relationships</h3>
          <span>{attached.length}</span>
          <ChevronDown size={16} aria-hidden="true" />
        </summary>
        {attached.length ? (
          <div className="relation-list">
            {attached.map((r) => (
              <div className="relation-item" key={r.id}>
                <div>
                  <strong>{other(r)}</strong>
                  <span>
                    {r.type === 'partner'
                      ? partnerKinshipLabel(r, otherPerson(r)?.sex || '').replace(/^./, (letter) =>
                          letter.toUpperCase(),
                        )
                      : relationLabel(r)}
                  </span>
                </div>
                <button
                  className="icon-button"
                  aria-label={`Remove relationship with ${other(r)}`}
                  title="Remove relationship"
                  onClick={() => onRemoveRelation(r.id)}
                >
                  <X size={16} />
                </button>
                <RelationshipFields
                  relation={r}
                  people={people}
                  referenceId={person.id}
                  onChange={onUpdateRelation}
                />
              </div>
            ))}
          </div>
        ) : (
          <p className="muted">No relationships yet.</p>
        )}
        <div className="relative-actions">
          <button className="button subtle" onClick={() => onAddRelative('parent')}>
            + Parent
          </button>
          <button className="button subtle" onClick={() => onAddRelative('child')}>
            + Child
          </button>
          <button className="button subtle" onClick={() => onAddRelative('partner')}>
            + Partner
          </button>
        </div>
        <div className="connect-box">
          <p>Connect to someone already in this tree</p>
          <div className="field-grid">
            <select
              aria-label="Connection role"
              value={connectMode === 'partner' ? 'partner' : connectMode ? 'parent-child' : ''}
              onChange={(e) =>
                setConnectMode(
                  e.target.value === 'parent-child'
                    ? 'child'
                    : e.target.value === 'partner'
                      ? 'partner'
                      : null,
                )
              }
            >
              <option value="">Choose relationship</option>
              <option value="parent-child">Parent / Child</option>
              <option value="partner">Partner</option>
            </select>
            {(connectMode === 'parent' || connectMode === 'child') && (
              <label>
                Parent in this connection
                <select
                  aria-label="Parent in new connection"
                  value={connectMode}
                  onChange={(e) => setConnectMode(e.target.value as ConnectMode)}
                >
                  <option value="child">{person.name || 'This person'}</option>
                  <option value="parent">Person being connected</option>
                </select>
              </label>
            )}
            <select
              aria-label="Person to connect"
              disabled={!connectMode}
              defaultValue=""
              onChange={(e) => {
                if (e.target.value && connectMode) {
                  onConnectTo(e.target.value, connectMode);
                  setConnectMode(null);
                }
                e.target.value = '';
              }}
            >
              <option value="">Choose person…</option>
              {people
                .filter((p) => p.id !== person.id)
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {displayName(p)}
                  </option>
                ))}
            </select>
          </div>
        </div>
      </details>
      <button className="button danger" onClick={onDelete}>
        <Trash2 size={16} />{' '}
        {deleteCount > 1 ? `Delete ${deleteCount} selected people` : 'Delete person'}
      </button>
    </div>
  );
}
