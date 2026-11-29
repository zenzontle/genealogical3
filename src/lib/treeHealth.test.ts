import { describe, expect, it } from 'vitest';
import { dateBounds, findTreeIssues, isProblem, type HealthRule } from './treeHealth';
import {
  makePerson,
  makeTree,
  type DateValue,
  type ParentKind,
  type Person,
  type Relation,
} from './model';

const NOW = new Date(2026, 10, 29);
const year = (value: number): DateValue => ({ precision: 'year', year: value });
const about = (value: number): DateValue => ({ precision: 'about', year: value });
const full = (value: string): DateValue => ({ precision: 'full', value });

function family() {
  const tree = makeTree();
  const person = (name: string, details: Partial<Person> = {}) => {
    const p = { ...makePerson(name), id: name, ...details };
    tree.people.push(p);
    return p;
  };
  const parent = (a: Person, b: Person, kind: ParentKind = 'biological') => {
    const relation: Relation = {
      id: `${a.id}>${b.id}`,
      type: 'parent',
      parentId: a.id,
      childId: b.id,
      kind,
    };
    tree.relations.push(relation);
    return relation;
  };
  const partner = (a: Person, b: Person) =>
    tree.relations.push({
      id: `${a.id}+${b.id}`,
      type: 'partner',
      personA: a.id,
      personB: b.id,
      status: 'current',
      union: 'married',
    });
  const issues = () => findTreeIssues(tree, NOW);
  const rules = () => issues().map((issue) => issue.rule);
  const only = (rule: HealthRule) => issues().filter((issue) => issue.rule === rule);
  return { tree, person, parent, partner, issues, rules, only };
}

describe('date bounds', () => {
  it('covers every day a date can mean, with a margin for estimates', () => {
    const day = (y: number, m: number, d: number) => {
      const date = new Date(0);
      date.setUTCFullYear(y, m - 1, d);
      return date.getTime() / 86_400_000;
    };
    expect(dateBounds({ precision: 'unknown' })).toBeNull();
    expect(dateBounds(full('1900-03-04'))).toEqual({
      earliest: day(1900, 3, 4),
      latest: day(1900, 3, 4),
    });
    expect(dateBounds(year(1900))).toEqual({
      earliest: day(1900, 1, 1),
      latest: day(1900, 12, 31),
    });
    expect(dateBounds(about(1900))).toEqual({
      earliest: day(1890, 1, 1),
      latest: day(1910, 12, 31),
    });
    // Years below 100 stay in the first century rather than mapping to the 1900s.
    expect(dateBounds(year(50))).toEqual({ earliest: day(50, 1, 1), latest: day(50, 12, 31) });
    expect(dateBounds(about(3))!.earliest).toBe(day(1, 1, 1));
  });
});

describe('tree check', () => {
  it('finds nothing in a consistent family', () => {
    const f = family();
    const mother = f.person('Mother', { sex: 'female', born: year(1950) }),
      father = f.person('Father', { sex: 'male', born: full('1948-05-01') }),
      child = f.person('Child', { born: full('1975-02-10') }),
      twin = f.person('Twin', { born: full('1975-02-11') }),
      younger = f.person('Younger', { born: full('1977-06-01') });
    f.partner(mother, father);
    for (const c of [child, twin, younger]) {
      f.parent(mother, c);
      f.parent(father, c);
    }
    expect(f.issues()).toEqual([]);
  });

  it('reports a parent born after their child as a conflict for biological links', () => {
    const f = family();
    const parent = f.person('Parent', { born: year(1990) }),
      child = f.person('Child', { born: year(1980) });
    const link = f.parent(parent, child);
    expect(f.only('parent-born-after-child')).toMatchObject([
      {
        severity: 'conflict',
        personIds: ['Child', 'Parent'],
        message: 'Parent is recorded as a parent of Child but was born after them.',
      },
    ]);
    expect(f.rules()).not.toContain('parent-too-young');
    if (link.type !== 'parent') throw Error();
    link.kind = 'unspecified';
    expect(f.only('parent-born-after-child')[0]).toMatchObject({
      severity: 'unlikely',
      hint: expect.stringContaining('set the parent type'),
    });
    link.kind = 'adoptive';
    expect(f.only('parent-born-after-child')[0].severity).toBe('conflict');
    for (const kind of ['step', 'guardian'] as const) {
      link.kind = kind;
      expect(f.issues()).toEqual([]);
    }
  });

  it('only flags ages that every possible date breaks', () => {
    const f = family();
    const parent = f.person('Parent', { born: year(1970) }),
      child = f.person('Child', { born: year(1982) });
    f.parent(parent, child);
    // Born in 1970 and 1982: possibly 12 by the end of 1982.
    expect(f.issues()).toEqual([]);
    child.born = year(1981);
    expect(f.only('parent-too-young')).toMatchObject([
      { severity: 'unlikely', message: 'Parent was at most 11 when Child was born.' },
    ]);
    // An estimate of 1970 could mean as early as 1960.
    parent.born = about(1970);
    expect(f.issues()).toEqual([]);
  });

  it('allows fathers older than mothers and ignores adoptive ages', () => {
    const f = family();
    const mother = f.person('Mother', { sex: 'female', born: year(1900) }),
      father = f.person('Father', { sex: 'male', born: year(1900) }),
      child = f.person('Child', { born: year(1965) });
    f.parent(mother, child);
    f.parent(father, child);
    expect(f.only('parent-too-old')).toMatchObject([
      { personIds: ['Child', 'Mother'], message: 'Mother was at least 64 when Child was born.' },
    ]);
    child.born = year(1985);
    expect(f.only('parent-too-old').map((issue) => issue.personIds[1])).toEqual([
      'Mother',
      'Father',
    ]);
    const relation = f.tree.relations.find((r) => r.id === 'Mother>Child')!;
    if (relation.type === 'parent') relation.kind = 'adoptive';
    expect(f.only('parent-too-old').map((issue) => issue.personIds[1])).toEqual(['Father']);
  });

  it('allows a child born months after their father died, but not after their mother', () => {
    const f = family();
    const mother = f.person('Mother', {
        sex: 'female',
        born: year(1900),
        died: full('1930-01-10'),
      }),
      father = f.person('Father', { sex: 'male', born: year(1900), died: full('1930-01-10') }),
      child = f.person('Child', { born: full('1930-08-01') });
    f.parent(mother, child);
    f.parent(father, child);
    expect(f.only('born-after-parent-died')).toMatchObject([
      { severity: 'conflict', personIds: ['Child', 'Mother'] },
    ]);
    child.born = full('1931-03-01');
    expect(f.only('born-after-parent-died').map((issue) => issue.personIds[1])).toEqual([
      'Mother',
      'Father',
    ]);
    // A death year could be as late as December.
    mother.died = year(1930);
    father.died = year(1930);
    child.born = full('1930-12-31');
    expect(f.only('born-after-parent-died')).toEqual([]);
  });

  it('counts biological parents and parents whose type is not set', () => {
    const f = family();
    const child = f.person('Child');
    const parents = ['A', 'B', 'C'].map((name) => f.person(name));
    const links = parents.map((p) => f.parent(p, child, 'unspecified'));
    expect(f.only('too-many-parents')).toMatchObject([
      { severity: 'unlikely', personIds: ['Child', 'A', 'B', 'C'] },
    ]);
    for (const link of links) if (link.type === 'parent') link.kind = 'biological';
    expect(f.only('too-many-parents')).toMatchObject([
      { severity: 'conflict', message: 'Child has 3 biological parents.' },
    ]);
    if (links[2].type === 'parent') links[2].kind = 'step';
    expect(f.only('too-many-parents')).toEqual([]);
  });

  it('flags children of one mother born days to months apart', () => {
    const f = family();
    const mother = f.person('Mother', { sex: 'female' }),
      first = f.person('First', { born: full('1980-01-01') }),
      second = f.person('Second', { born: full('1980-04-01') }),
      third = f.person('Third', { born: year(1980) });
    for (const c of [first, second, third]) f.parent(mother, c);
    expect(f.only('siblings-born-too-close')).toMatchObject([
      {
        personIds: ['Second', 'First', 'Mother'],
        message: 'First and Second were born 91 days apart, both to Mother.',
      },
    ]);
    second.born = full('1980-06-30');
    expect(f.only('siblings-born-too-close')).toHaveLength(1);
    second.born = full('1980-07-01');
    expect(f.only('siblings-born-too-close')).toEqual([]);
    mother.sex = 'male';
    second.born = full('1980-04-01');
    expect(f.only('siblings-born-too-close')).toEqual([]);
  });

  it('flags partners who are also parent and child, and partners who never overlapped', () => {
    const f = family();
    const a = f.person('A', { born: year(1900), died: year(1950) }),
      b = f.person('B', { born: year(1951) });
    f.partner(a, b);
    expect(f.only('partners-never-met')).toMatchObject([
      { message: 'A died before their partner B was born.', personIds: ['A', 'B'] },
    ]);
    b.born = year(1950);
    expect(f.only('partners-never-met')).toEqual([]);
    f.parent(a, b);
    expect(f.only('partner-and-parent')).toMatchObject([
      { severity: 'conflict', personIds: ['A', 'B'] },
    ]);
  });

  it('suggests marking very old people deceased, and flags them if marked living', () => {
    const f = family();
    const old = f.person('Old', { born: year(1900) }),
      living = f.person('Living', { born: full('1905-11-28'), lifeStatus: 'living' }),
      young = f.person('Young', { born: full('1905-11-30'), lifeStatus: 'living' });
    f.person('Deceased', { born: year(1800), lifeStatus: 'deceased' });
    f.person('Estimate', { born: about(1910) });
    f.tree.people.forEach((p, i) => {
      if (i) f.parent(f.tree.people[0], p, 'guardian');
    });
    // An unknown status is only incomplete, so it doesn't count as a problem.
    expect(f.only('implausible-age')).toMatchObject([
      {
        severity: 'unlikely',
        personIds: [living.id],
        message: 'Living is marked as living but would be at least 121 years old.',
        fix: { kind: 'mark-deceased', personId: living.id },
      },
      {
        severity: 'incomplete',
        personIds: [old.id],
        message: "Old would be at least 125 years old, but isn't marked as deceased.",
        fix: { kind: 'mark-deceased', personId: old.id },
      },
    ]);
    expect(f.issues().filter(isProblem)).toHaveLength(1);
    // A day short of their 121st birthday.
    expect(f.only('implausible-age').map((issue) => issue.personIds[0])).not.toContain(young.id);
  });

  it('counts ages in calendar years, so exact birthdays across 1900 are not off by one', () => {
    const f = family();
    const parent = f.person('Parent', { born: full('1896-03-01') }),
      child = f.person('Child', { born: full('1908-03-01') });
    f.parent(parent, child);
    expect(f.only('parent-too-young')).toEqual([]);
    child.born = full('1908-02-29');
    expect(f.only('parent-too-young')[0].message).toBe(
      'Parent was at most 11 when Child was born.',
    );
    const long = f.person('Long', { born: full('1803-11-30'), died: full('1924-11-29') });
    f.parent(parent, long, 'guardian');
    expect(f.only('long-life')).toEqual([]);
    long.died = full('1924-11-30');
    expect(f.only('long-life')[0].message).toBe('Long lived at least 121 years.');
  });

  it('flags long lives, unnamed people, unconnected people and unassigned links', () => {
    const f = family();
    const long = f.person('Long', { born: year(1800), died: year(1925) });
    f.person('', {});
    const a = f.person('A'),
      b = f.person('B');
    f.tree.relations.push({
      id: 'link',
      type: 'unassigned',
      personA: a.id,
      personB: b.id,
      sourceHandle: 'right',
      targetHandle: 'left',
    });
    const issues = f.issues();
    expect(issues.map((issue) => issue.rule)).toEqual([
      'long-life',
      'unconnected',
      'unnamed',
      'unconnected',
      'unassigned-connection',
    ]);
    expect(issues[0]).toMatchObject({
      personIds: [long.id],
      message: 'Long lived at least 124 years.',
    });
    expect(issues[3].message).toBe("Unnamed person isn't connected to anyone.");
    expect(issues[4]).toMatchObject({ relationId: 'link', personIds: ['A', 'B'] });
    expect(issues.filter(isProblem).map((issue) => issue.rule)).toEqual(['long-life']);
    // A lone person in a new tree isn't flagged as unconnected.
    expect(findTreeIssues({ people: [makePerson('Solo')], relations: [] }, NOW)).toEqual([]);
  });

  it('keeps issue ids unique and stable, and orders by severity then tree order', () => {
    const f = family();
    const b = f.person('B', { born: year(1990) }),
      a = f.person('A', { born: year(1980) }),
      c = f.person('C');
    f.parent(b, a);
    f.parent(a, c, 'unspecified');
    f.tree.relations.push({
      id: 'link',
      type: 'unassigned',
      personA: c.id,
      personB: b.id,
      sourceHandle: 'right',
      targetHandle: 'left',
    });
    const first = f.issues();
    expect(first.map((issue) => issue.severity)).toEqual(['conflict', 'incomplete']);
    expect(new Set(first.map((issue) => issue.id)).size).toBe(first.length);
    f.tree.people.reverse();
    expect(f.issues().map((issue) => issue.id)).toEqual(first.map((issue) => issue.id));
  });
});
