import { describe, expect, it } from 'vitest';
import {
  calculateKinships,
  commonAncestorId,
  describeKinshipPath,
  kinshipPathIds,
  partnerKinshipLabel,
} from './kinship';
import {
  makePerson,
  makeTree,
  setHomePerson,
  type ParentKind,
  type Person,
  type Relation,
} from './model';

function family() {
  const tree = makeTree();
  const person = (name: string, sex: Person['sex'] = '') => {
    const p = { ...makePerson(name), id: name, sex };
    tree.people.push(p);
    return p;
  };
  const parent = (a: Person, b: Person, kind: ParentKind = 'biological') =>
    tree.relations.push({
      id: `${a.id}-${b.id}`,
      type: 'parent',
      parentId: a.id,
      childId: b.id,
      kind,
    });
  const partner = (
    a: Person,
    b: Person,
    status: 'current' | 'former' | 'unspecified' = 'current',
    union: 'married' | 'unmarried' | 'unspecified' = 'married',
  ) =>
    tree.relations.push({
      id: `${a.id}-${b.id}`,
      type: 'partner',
      personA: a.id,
      personB: b.id,
      status,
      union,
    });
  const home = person('Home');
  tree.homePersonId = home.id;
  const results = () => calculateKinships(tree);
  const label = (p: Person) => results().get(p.id)!.primary.label;
  return { tree, home, person, parent, partner, results, label };
}

describe('kinship relative to home', () => {
  it('updates wife/husband labels in both directions as sex, union, status and home change', () => {
    const f = family();
    f.home.sex = 'male';
    const spouse = f.person('Spouse', 'female');
    f.partner(f.home, spouse);
    const link = f.tree.relations[0] as Extract<Relation, { type: 'partner' }>;
    expect(f.label(spouse)).toBe('Wife');
    expect(partnerKinshipLabel(link, spouse.sex)).toBe('wife');
    f.tree.homePersonId = spouse.id;
    expect(f.label(f.home)).toBe('Husband');
    f.home.sex = 'other';
    expect(f.label(f.home)).toBe('Spouse');
    link.status = 'former';
    expect(f.label(f.home)).toBe('Ex-spouse');
    expect(partnerKinshipLabel(link, spouse.sex)).toBe('ex-wife');
    link.status = 'current';
    link.union = 'unmarried';
    expect(f.label(f.home)).toBe('Partner');
    link.union = 'unspecified';
    expect(f.label(f.home)).toBe('Partner');
  });
  it('calculates ancestors, descendants, siblings, aunts, nieces, and cousins', () => {
    const f = family();
    const mother = f.person('Mother', 'female'),
      grandmother = f.person('Grandmother', 'female'),
      great = f.person('Great', 'male'),
      older = f.person('Older', 'other');
    const brother = f.person('Brother', 'male'),
      aunt = f.person('Aunt', 'female'),
      cousin = f.person('Cousin'),
      removed = f.person('Removed'),
      niece = f.person('Niece', 'female');
    const son = f.person('Son', 'male'),
      grandchild = f.person('Grandchild'),
      greatChild = f.person('GreatChild', 'female');
    f.parent(mother, f.home);
    f.parent(grandmother, mother);
    f.parent(great, grandmother);
    f.parent(older, great);
    f.parent(mother, brother);
    f.parent(grandmother, aunt);
    f.parent(aunt, cousin);
    f.parent(cousin, removed);
    f.parent(brother, niece);
    f.parent(f.home, son);
    f.parent(son, grandchild);
    f.parent(grandchild, greatChild);
    const results = f.results();
    for (const [p, expected] of [
      [mother, 'Mother'],
      [grandmother, 'Grandmother'],
      [great, 'Great-grandfather'],
      [older, '2× great-grandparent'],
      [brother, 'Brother'],
      [aunt, 'Aunt'],
      [cousin, '1st cousin'],
      [removed, '1st cousin once removed'],
      [niece, 'Niece'],
      [son, 'Son'],
      [grandchild, 'Grandchild'],
      [greatChild, 'Great-granddaughter'],
    ] as const) {
      expect(results.get(p.id)!.primary.label).toBe(expected);
    }
    expect(results.get(f.home.id)!.primary.label).toBe('Home person');
    expect(f.tree).toEqual(setHomePerson(f.tree, f.home.id));
  });

  it('handles distant cousins, removals, great aunts and great nephews', () => {
    const f = family();
    const ancestor = f.person('Ancestor'),
      p = f.person('Parent'),
      gp = f.person('Grandparent'),
      aunt = f.person('GreatAunt', 'female'),
      cousinParent = f.person('CousinParent'),
      cousin = f.person('SecondCousin'),
      next = f.person('Next'),
      last = f.person('Last'),
      sibling = f.person('Sibling'),
      niece = f.person('Niece'),
      nephew = f.person('GreatNephew', 'male');
    f.parent(ancestor, gp);
    f.parent(gp, p);
    f.parent(p, f.home);
    f.parent(ancestor, aunt);
    f.parent(aunt, cousinParent);
    f.parent(cousinParent, cousin);
    f.parent(cousin, next);
    f.parent(next, last);
    f.parent(p, sibling);
    f.parent(sibling, niece);
    f.parent(niece, nephew);
    expect(f.label(aunt)).toBe('Great-aunt');
    expect(f.label(cousin)).toBe('2nd cousin');
    expect(f.label(last)).toBe('2nd cousin twice removed');
    expect(f.label(nephew)).toBe('Great-nephew');
  });

  it('counts adoption and unspecified parentage without claiming biological or full siblings', () => {
    const f = family();
    const parent = f.person('AdoptiveParent'),
      sibling = f.person('Sibling', 'other'),
      aunt = f.person('Aunt'),
      grandparent = f.person('Grandparent');
    f.parent(parent, f.home, 'adoptive');
    f.parent(parent, sibling, 'unspecified');
    f.parent(grandparent, parent, 'adoptive');
    f.parent(grandparent, aunt);
    expect(f.label(parent)).toBe('Parent');
    expect(f.label(sibling)).toBe('Sibling');
    expect(f.label(aunt)).toBe('Aunt/uncle');
    const path = describeKinshipPath(f.home, f.results().get(sibling.id)!.primary, f.tree.people);
    expect(path).toContain('(adoptive)');
    expect(path).toContain('(unspecified)');
    expect(path).not.toMatch(/half|full/);
  });

  it('keeps step, guardian, partner, and mixed paths explicit', () => {
    const f = family();
    const stepfather = f.person('Stepfather', 'male'),
      guardian = f.person('Guardian'),
      ward = f.person('Ward'),
      otherChild = f.person('OtherChild'),
      ex = f.person('Ex', 'female'),
      companion = f.person('Companion'),
      friend = f.person('Friend');
    f.parent(stepfather, f.home, 'step');
    f.parent(guardian, f.home, 'guardian');
    f.parent(f.home, ward, 'guardian');
    f.parent(stepfather, otherChild);
    f.partner(f.home, ex, 'former');
    f.partner(f.home, companion, 'former', 'unmarried');
    f.partner(ex, friend, 'unspecified', 'unspecified');
    expect(f.label(stepfather)).toBe('Stepfather');
    expect(f.label(guardian)).toBe('Guardian');
    expect(f.label(ward)).toBe('Ward');
    expect(f.label(otherChild)).toBe('Stepfather → child');
    expect(f.label(ex)).toBe('Ex-wife');
    expect(f.label(companion)).toBe('Former partner');
    expect(f.label(friend)).toBe('Ex-wife → partner');
    const coParent = f.person('CoParent');
    f.parent(coParent, ward);
    expect(f.label(coParent)).toBe('Ward → parent');
    f.partner(companion, friend);
    expect(f.results().get(friend.id)!.paths).toHaveLength(2);
  });

  it('uses only equally shortest paths and stable order, collapsing repeated labels', () => {
    const f = family();
    const p = f.person('Parent'),
      target = f.person('Target', 'female'),
      partner = f.person('Partner'),
      second = f.person('SecondParent');
    f.parent(p, f.home);
    f.parent(p, target);
    f.partner(f.home, partner);
    f.parent(partner, target);
    f.parent(second, f.home);
    f.parent(second, target);
    const before = f.results();
    const result = before.get(target.id)!;
    expect(result.primary.label).toBe('Sister');
    expect(result.alternatives.map((match) => match.label)).toEqual(['Spouse → daughter']);
    expect(result.paths).toHaveLength(3);
    f.tree.people.reverse();
    f.tree.relations.reverse();
    expect(f.results().get(target.id)).toEqual(result);
    f.partner(f.home, target);
    expect(f.results().get(target.id)!.primary.label).toBe('Wife');
    expect(f.results().get(target.id)!.alternatives).toHaveLength(0);
  });

  it('preserves ancestor prefixes when collateral ties exceed the path limit', () => {
    const f = family();
    const target = f.person('Target'),
      ancestor = f.person('Ancestor');
    for (let up = 1; up <= 7; up++) {
      let previous = f.home;
      for (let i = 0; i < 7; i++) {
        const next = i === 6 ? target : f.person(`route-${up}-${i}`);
        const before = f.tree.relations.length;
        if (i < up) f.parent(next, previous);
        else f.parent(previous, next);
        f.tree.relations[before].id = `${up === 7 ? 'z' : 'a'}-${up}-${i}`;
        previous = next;
      }
    }
    f.parent(ancestor, target);
    const results = f.results();
    expect(results.get(target.id)!.paths).toHaveLength(5);
    expect(results.get(target.id)!.truncated).toBe(true);
    expect(results.get(ancestor.id)!.primary.label).toBe('6× great-grandparent');
  });

  it('hides calculations without home and excludes unassigned and disconnected paths', () => {
    const f = family();
    const disconnected = f.person('Disconnected'),
      unassigned = f.person('Unassigned');
    f.tree.relations.push({
      id: 'not-set',
      type: 'unassigned',
      personA: f.home.id,
      personB: unassigned.id,
      sourceHandle: 'top',
      targetHandle: 'left',
    });
    expect(f.label(disconnected)).toBe('Relationship not established');
    expect(f.label(unassigned)).toBe('Relationship not established');
    expect(calculateKinships(setHomePerson(f.tree, null)).size).toBe(0);
  });

  it('updates for changing home, sex, names, and relationship kinds', () => {
    const f = family();
    const parent = f.person('Parent');
    f.parent(parent, f.home);
    expect(f.label(parent)).toBe('Parent');
    parent.sex = 'female';
    expect(f.label(parent)).toBe('Mother');
    parent.name = 'Renamed';
    expect(
      describeKinshipPath(f.home, f.results().get(parent.id)!.primary, f.tree.people),
    ).toContain('Renamed');
    (f.tree.relations[0] as Extract<Relation, { type: 'parent' }>).kind = 'guardian';
    expect(f.label(parent)).toBe('Guardian');
    f.tree.homePersonId = parent.id;
    expect(f.label(f.home)).toBe('Ward');
  });

  it('bounds branching and discloses omitted shortest paths in a dense 2,000-person graph', () => {
    const f = family();
    const parents = Array.from({ length: 30 }, (_, i) => f.person(`P${i}`));
    for (const p of parents) f.parent(p, f.home);
    for (let i = f.tree.people.length; i < 2000; i++) {
      const child = f.person(`C${i}`);
      for (const p of parents) f.parent(p, child);
    }
    const started = performance.now();
    const results = f.results();
    expect(results.size).toBe(2000);
    expect(results.get('C100')!.primary.label).toBe('Sibling');
    expect(results.get('C100')!.paths).toHaveLength(5);
    expect(results.get('C100')!.truncated).toBe(true);
    expect(performance.now() - started).toBeLessThan(5000);
  });

  it.each([100, 300])('handles the %i-person generation-grid fixture shape', (count) => {
    const f = family();
    for (let i = 1; i < count; i++) f.person(`Person${i}`);
    for (let i = 20; i < count; i++) f.parent(f.tree.people[i - 20], f.tree.people[i]);
    expect(f.results().size).toBe(count);
    expect(f.results().get(f.tree.people[20].id)!.primary.label).toBe('Child');
  });
});

describe('half-siblings', () => {
  it('labels a sibling who shares exactly one of two recorded parents', () => {
    const f = family();
    const mother = f.person('Mother', 'female'),
      father = f.person('Father', 'male'),
      stepfather = f.person('Stepfather', 'male');
    const half = f.person('Half', 'male'),
      full = f.person('Full', 'female');
    f.parent(mother, f.home);
    f.parent(father, f.home);
    f.parent(mother, half);
    f.parent(stepfather, half);
    f.parent(mother, full);
    f.parent(father, full);
    expect(f.label(half)).toBe('Half-brother');
    expect(f.label(full)).toBe('Sister');
  });

  it('stays neutral when either side has only one recorded parent', () => {
    const f = family();
    const mother = f.person('Mother', 'female'),
      father = f.person('Father', 'male');
    const sibling = f.person('Sibling');
    f.parent(mother, f.home);
    f.parent(father, f.home);
    f.parent(mother, sibling);
    expect(f.label(sibling)).toBe('Sibling');
  });
});

describe('kinshipPathIds', () => {
  it('collects the home person, each person reached and the relations used', () => {
    const f = family();
    const parent = f.person('Parent');
    const grandparent = f.person('Grandparent');
    f.parent(parent, f.home);
    f.parent(grandparent, parent);
    const path = kinshipPathIds(f.home.id, f.results().get(grandparent.id)!.primary);
    expect([...path.people]).toEqual(['Home', 'Parent', 'Grandparent']);
    expect([...path.relations]).toEqual(['Parent-Home', 'Grandparent-Parent']);
  });
});

describe('in-law relatives', () => {
  it('names relatives a current partner brings', () => {
    const f = family();
    const spouse = f.person('Spouse'),
      motherInLaw = f.person('MotherInLaw', 'female'),
      brotherInLaw = f.person('BrotherInLaw', 'male'),
      parent = f.person('Parent'),
      sister = f.person('Sister', 'female'),
      sistersHusband = f.person('SistersHusband', 'male'),
      daughter = f.person('Daughter', 'female'),
      sonInLaw = f.person('SonInLaw', 'male');
    f.partner(f.home, spouse);
    f.parent(motherInLaw, spouse);
    f.parent(motherInLaw, brotherInLaw);
    f.parent(parent, f.home);
    f.parent(parent, sister);
    f.partner(sister, sistersHusband);
    f.parent(f.home, daughter);
    f.partner(daughter, sonInLaw);
    expect(f.label(motherInLaw)).toBe('Mother-in-law');
    expect(f.label(brotherInLaw)).toBe('Brother-in-law');
    expect(f.label(sistersHusband)).toBe('Brother-in-law');
    expect(f.label(sonInLaw)).toBe('Son-in-law');
    motherInLaw.sex = '';
    expect(f.label(motherInLaw)).toBe('Parent-in-law');
  });

  it('keeps former, unmarried and step links as explicit paths', () => {
    const f = family();
    const spouse = f.person('Spouse', 'female'),
      mother = f.person('Mother', 'female'),
      stepParent = f.person('StepParent'),
      stepChild = f.person('StepChild');
    f.partner(f.home, spouse, 'former');
    f.parent(mother, spouse);
    f.parent(stepParent, stepChild, 'step');
    f.partner(f.home, stepParent, 'current', 'unmarried');
    expect(f.label(mother)).toBe('Ex-wife → mother');
    expect(f.label(stepChild)).toBe('Partner → stepchild');
    const link = f.tree.relations[0] as Extract<Relation, { type: 'partner' }>;
    link.status = 'unspecified';
    link.union = 'unspecified';
    expect(f.label(mother)).toBe('Mother-in-law');
  });
});

describe('relationships between any two people', () => {
  it('works from any person, not only the home person', () => {
    const f = family();
    const grandparent = f.person('Grandparent', 'female'),
      a = f.person('A'),
      b = f.person('B'),
      cousin = f.person('Cousin', 'male'),
      child = f.person('Child');
    f.parent(grandparent, a);
    f.parent(grandparent, b);
    f.parent(a, f.home);
    f.parent(b, cousin);
    f.parent(cousin, child);
    const fromCousin = calculateKinships({ ...f.tree, homePersonId: cousin.id });
    expect(fromCousin.get(f.home.id)!.primary.label).toBe('1st cousin');
    expect(fromCousin.get(child.id)!.primary.label).toBe('Child');
    const fromChild = calculateKinships({ ...f.tree, homePersonId: child.id });
    expect(fromChild.get(f.home.id)!.primary.label).toBe('1st cousin once removed');
    expect(commonAncestorId(fromChild.get(f.home.id)!.primary)).toBe(grandparent.id);
    // The tree's own home person is unaffected.
    expect(f.label(cousin)).toBe('1st cousin');
  });

  it('finds a common ancestor only where a path turns from going up to going down', () => {
    const f = family();
    const parent = f.person('Parent'),
      grandparent = f.person('Grandparent'),
      sibling = f.person('Sibling'),
      spouse = f.person('Spouse'),
      child = f.person('Child');
    f.parent(grandparent, parent);
    f.parent(parent, f.home);
    f.parent(parent, sibling);
    f.partner(f.home, spouse);
    f.parent(f.home, child);
    const primary = (p: Person) => f.results().get(p.id)!.primary;
    expect(commonAncestorId(primary(sibling))).toBe(parent.id);
    expect(commonAncestorId(primary(grandparent))).toBeNull();
    expect(commonAncestorId(primary(child))).toBeNull();
    expect(commonAncestorId(primary(spouse))).toBeNull();
    expect(commonAncestorId({ label: '', steps: [] })).toBeNull();
    // A step or guardian link means the turning point isn't a shared ancestor.
    const stepParent = f.person('StepParent'),
      stepSibling = f.person('StepSibling');
    f.parent(stepParent, f.home, 'step');
    f.parent(stepParent, stepSibling);
    expect(primary(stepSibling).label).toBe('Stepparent → child');
    expect(commonAncestorId(primary(stepSibling))).toBeNull();
  });
});
