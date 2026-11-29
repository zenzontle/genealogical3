import { relationEndpoints, type DateValue, type Relation, type Tree } from './model';
import { displayName } from './personNames';

/** Conflicts can't be true as recorded; unlikely issues are probably mistakes. */
export type HealthSeverity = 'conflict' | 'unlikely' | 'incomplete';
export type HealthRule =
  | 'parent-born-after-child'
  | 'parent-too-young'
  | 'parent-too-old'
  | 'born-after-parent-died'
  | 'too-many-parents'
  | 'siblings-born-too-close'
  | 'partner-and-parent'
  | 'partners-never-met'
  | 'implausible-age'
  | 'long-life'
  | 'unassigned-connection'
  | 'unnamed'
  | 'unconnected';
export type HealthFix = { kind: 'mark-deceased'; personId: string };
export type HealthIssue = {
  /** Stable across checks while the same people and links are involved. */
  id: string;
  rule: HealthRule;
  severity: HealthSeverity;
  message: string;
  hint?: string;
  /** The first person is the one to show on the canvas. */
  personIds: string[];
  /** A connection to open instead of a person. */
  relationId?: string;
  fix?: HealthFix;
};

const DAY = 86_400_000;
/** An estimate has no recorded tolerance, so allow this many years either way. */
export const ABOUT_TOLERANCE_YEARS = 10;
export const MIN_PARENT_AGE = 12;
export const MAX_MOTHER_AGE = 60;
export const MAX_PARENT_AGE = 80;
export const MAX_AGE = 120;
/** A father can die before his child is born; allow a full pregnancy. */
const POSTHUMOUS_DAYS = 300;
const MIN_SIBLING_GAP_DAYS = 2;
const MAX_IMPOSSIBLE_SIBLING_GAP_DAYS = 182;
const severityOrder: Record<HealthSeverity, number> = { conflict: 0, unlikely: 1, incomplete: 2 };

/** Days since 1970 at UTC midnight; Date.UTC would shift years below 100 into the 1900s. */
function dayNumber(year: number, month: number, day: number) {
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  return Math.round(date.getTime() / DAY);
}
type Bounds = { earliest: number; latest: number };
/** The earliest and latest day a recorded date can mean, or null when unknown. */
export function dateBounds(date: DateValue): Bounds | null {
  if (date.precision === 'unknown') return null;
  if (date.precision === 'full') {
    const [year, month, day] = date.value.split('-').map(Number);
    const value = dayNumber(year, month, day);
    return { earliest: value, latest: value };
  }
  const margin = date.precision === 'about' ? ABOUT_TOLERANCE_YEARS : 0;
  return {
    earliest: dayNumber(Math.max(1, date.year - margin), 1, 1),
    latest: dayNumber(date.year + margin, 12, 31),
  };
}
/** Whole calendar years from one day number to a later one, as birthdays count them. */
function years(from: number, to: number) {
  const start = new Date(from * DAY),
    end = new Date(to * DAY);
  const beforeAnniversary =
    end.getUTCMonth() < start.getUTCMonth() ||
    (end.getUTCMonth() === start.getUTCMonth() && end.getUTCDate() < start.getUTCDate());
  return end.getUTCFullYear() - start.getUTCFullYear() - Number(beforeAnniversary);
}
const today = (now: Date) => dayNumber(now.getFullYear(), now.getMonth() + 1, now.getDate());

type ParentLink = Extract<Relation, { type: 'parent' }>;
const setTypeHint = 'If this is a step, adoptive or guardian link, set the parent type.';

/** Likely data problems in a tree, most serious first. Dates of any precision are compared
 * only where every value they could mean breaks the rule, so estimates rarely raise alarms. */
export function findTreeIssues(
  tree: Pick<Tree, 'people' | 'relations'>,
  now = new Date(),
): HealthIssue[] {
  const issues: HealthIssue[] = [];
  const people = new Map(tree.people.map((p) => [p.id, p]));
  const order = new Map(tree.people.map((p, i) => [p.id, i]));
  const name = (id: string) => displayName(people.get(id));
  const born = new Map<string, Bounds | null>();
  const died = new Map<string, Bounds | null>();
  for (const p of tree.people) {
    born.set(p.id, dateBounds(p.born));
    died.set(p.id, dateBounds(p.died));
  }
  const ids = new Set<string>();
  const add = (issue: Omit<HealthIssue, 'id'>, key = issue.personIds.join(',')) => {
    let id = `${issue.rule}:${key}`;
    for (let n = 2; ids.has(id); n++) id = `${issue.rule}:${key}:${n}`;
    ids.add(id);
    issues.push({ id, ...issue });
  };

  const linked = new Set<string>();
  const parentsOf = new Map<string, ParentLink[]>();
  const pairs = new Map<string, Relation[]>();
  for (const r of tree.relations) {
    const [a, b] = relationEndpoints(r);
    if (!people.has(a) || !people.has(b)) continue;
    linked.add(a).add(b);
    const pair = [a, b].sort().join(',');
    pairs.set(pair, [...(pairs.get(pair) ?? []), r]);
    if (r.type === 'parent') parentsOf.set(r.childId, [...(parentsOf.get(r.childId) ?? []), r]);
    else if (r.type === 'unassigned')
      add(
        {
          rule: 'unassigned-connection',
          severity: 'incomplete',
          message: `The connection between ${name(a)} and ${name(b)} has no relationship type.`,
          personIds: [a, b],
          relationId: r.id,
        },
        r.id,
      );
  }

  for (const r of tree.relations) {
    if (r.type !== 'parent' || !people.has(r.parentId) || !people.has(r.childId)) continue;
    const parent = people.get(r.parentId)!,
      child = r.childId;
    const parentBorn = born.get(parent.id),
      parentDied = died.get(parent.id),
      childBorn = born.get(child);
    const personIds = [child, parent.id];
    // Step parents and guardians can be any age, and may be younger than the child.
    if (!childBorn || r.kind === 'step' || r.kind === 'guardian') continue;
    // An unspecified link might be a step link, so a mismatch is only unlikely.
    const severity = r.kind === 'unspecified' ? 'unlikely' : 'conflict';
    const hint = r.kind === 'unspecified' ? setTypeHint : undefined;
    if (parentBorn && parentBorn.earliest > childBorn.latest) {
      add({
        rule: 'parent-born-after-child',
        severity,
        message: `${name(parent.id)} is recorded as a parent of ${name(child)} but was born after them.`,
        hint,
        personIds,
      });
      continue;
    }
    // An adoptive parent's age and death don't limit when the child was born.
    if (r.kind === 'adoptive') continue;
    if (parentBorn && years(parentBorn.earliest, childBorn.latest) < MIN_PARENT_AGE)
      add({
        rule: 'parent-too-young',
        severity: 'unlikely',
        message: `${name(parent.id)} was at most ${years(parentBorn.earliest, childBorn.latest)} when ${name(child)} was born.`,
        hint,
        personIds,
      });
    const maxAge = parent.sex === 'female' ? MAX_MOTHER_AGE : MAX_PARENT_AGE;
    if (parentBorn && years(parentBorn.latest, childBorn.earliest) > maxAge)
      add({
        rule: 'parent-too-old',
        severity: 'unlikely',
        message: `${name(parent.id)} was at least ${years(parentBorn.latest, childBorn.earliest)} when ${name(child)} was born.`,
        hint,
        personIds,
      });
    const grace = parent.sex === 'female' ? 0 : POSTHUMOUS_DAYS;
    if (parentDied && childBorn.earliest > parentDied.latest + grace)
      add({
        rule: 'born-after-parent-died',
        severity,
        message: `${name(child)} was born after ${name(parent.id)} died.`,
        hint,
        personIds,
      });
  }

  for (const [child, links] of parentsOf) {
    const biological = links.filter((r) => r.kind === 'biological');
    const possible = links.filter((r) => r.kind === 'biological' || r.kind === 'unspecified');
    if (biological.length > 2)
      add({
        rule: 'too-many-parents',
        severity: 'conflict',
        message: `${name(child)} has ${biological.length} biological parents.`,
        hint: 'Set the parent type of any step, adoptive or guardian links.',
        personIds: [child, ...biological.map((r) => r.parentId)],
      });
    else if (possible.length > 2)
      add({
        rule: 'too-many-parents',
        severity: 'unlikely',
        message: `${name(child)} has ${possible.length} parents who could be biological.`,
        hint: 'Set the parent type of any step, adoptive or guardian links.',
        personIds: [child, ...possible.map((r) => r.parentId)],
      });
  }

  // Exact dates only: children of the same mother can't be born days to months apart.
  const childrenOfMother = new Map<string, { id: string; day: number }[]>();
  for (const r of tree.relations) {
    if (r.type !== 'parent' || (r.kind !== 'biological' && r.kind !== 'unspecified')) continue;
    const child = people.get(r.childId);
    if (people.get(r.parentId)?.sex !== 'female' || child?.born.precision !== 'full') continue;
    const day = born.get(child.id)!.earliest;
    childrenOfMother.set(r.parentId, [
      ...(childrenOfMother.get(r.parentId) ?? []),
      { id: child.id, day },
    ]);
  }
  for (const [mother, children] of childrenOfMother) {
    children.sort((a, b) => a.day - b.day || order.get(a.id)! - order.get(b.id)!);
    for (let i = 1; i < children.length; i++) {
      const gap = children[i].day - children[i - 1].day;
      if (gap < MIN_SIBLING_GAP_DAYS || gap >= MAX_IMPOSSIBLE_SIBLING_GAP_DAYS) continue;
      const [first, second] = [children[i - 1].id, children[i].id];
      add({
        rule: 'siblings-born-too-close',
        severity: 'unlikely',
        message: `${name(first)} and ${name(second)} were born ${gap} days apart, both to ${name(mother)}.`,
        personIds: [second, first, mother],
      });
    }
  }

  for (const [pair, links] of pairs) {
    const [a, b] = pair.split(',');
    const [first, second] = order.get(a)! <= order.get(b)! ? [a, b] : [b, a];
    if (links.some((r) => r.type === 'partner') && links.some((r) => r.type === 'parent'))
      add({
        rule: 'partner-and-parent',
        severity: 'conflict',
        message: `${name(first)} and ${name(second)} are linked both as partners and as parent and child.`,
        hint: 'Remove the link that is wrong.',
        personIds: [first, second],
      });
    if (!links.some((r) => r.type === 'partner')) continue;
    for (const [earlier, later] of [
      [first, second],
      [second, first],
    ]) {
      const death = died.get(earlier),
        birth = born.get(later);
      if (death && birth && death.latest < birth.earliest)
        add({
          rule: 'partners-never-met',
          severity: 'unlikely',
          message: `${name(earlier)} died before their partner ${name(later)} was born.`,
          personIds: [earlier, later],
        });
    }
  }

  const current = today(now);
  for (const p of tree.people) {
    const birth = born.get(p.id),
      death = died.get(p.id);
    if (birth && !death && p.lifeStatus !== 'deceased' && years(birth.latest, current) > MAX_AGE)
      add({
        rule: 'implausible-age',
        // An unknown status is only incomplete; a living status is probably a mistake.
        severity: p.lifeStatus === 'living' ? 'unlikely' : 'incomplete',
        message:
          p.lifeStatus === 'living'
            ? `${name(p.id)} is marked as living but would be at least ${years(birth.latest, current)} years old.`
            : `${name(p.id)} would be at least ${years(birth.latest, current)} years old, but isn't marked as deceased.`,
        personIds: [p.id],
        fix: { kind: 'mark-deceased', personId: p.id },
      });
    if (birth && death && years(birth.latest, death.earliest) > MAX_AGE)
      add({
        rule: 'long-life',
        severity: 'unlikely',
        message: `${name(p.id)} lived at least ${years(birth.latest, death.earliest)} years.`,
        personIds: [p.id],
      });
    if (!p.name.trim())
      add({
        rule: 'unnamed',
        severity: 'incomplete',
        message: 'Someone in this tree has no name.',
        personIds: [p.id],
      });
    if (tree.people.length > 1 && !linked.has(p.id))
      add({
        rule: 'unconnected',
        severity: 'incomplete',
        message: `${name(p.id)} isn't connected to anyone.`,
        personIds: [p.id],
      });
  }

  return issues
    .map((issue, index) => ({ issue, index }))
    .sort(
      (a, b) =>
        severityOrder[a.issue.severity] - severityOrder[b.issue.severity] ||
        order.get(a.issue.personIds[0])! - order.get(b.issue.personIds[0])! ||
        a.index - b.index,
    )
    .map(({ issue }) => issue);
}

export const isProblem = (issue: HealthIssue) => issue.severity !== 'incomplete';
