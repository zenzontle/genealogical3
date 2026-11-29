// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RelationshipFinder } from './RelationshipFinder';
import { calculateKinships } from '../lib/kinship';
import { makePerson, makeTree, type Person, type Tree } from '../lib/model';

afterEach(cleanup);
function cousins() {
  const tree: Tree = makeTree();
  const person = (name: string, sex: Person['sex'] = '') => {
    const p = { ...makePerson(name), id: name, sex };
    tree.people.push(p);
    return p;
  };
  const grandmother = person('Rosa', 'female'),
    a = person('Pia'),
    b = person('Tom'),
    ana = person('Ana', 'female'),
    luis = person('Luis', 'male'),
    loner = person('Loner');
  for (const [parent, child] of [
    [grandmother, a],
    [grandmother, b],
    [a, ana],
    [b, luis],
  ])
    tree.relations.push({
      id: `${parent.id}-${child.id}`,
      type: 'parent',
      parentId: parent.id,
      childId: child.id,
      kind: 'biological',
    });
  const relate = (from: Person, to: Person) =>
    calculateKinships({ ...tree, homePersonId: to.id }).get(from.id);
  return { tree, ana, luis, loner, relate };
}
function finder(other: Person | null, highlighted = false) {
  const f = cousins();
  const onChoose = vi.fn();
  render(
    <RelationshipFinder
      person={f.ana}
      other={other}
      people={f.tree.people}
      kinship={other ? f.relate(f.ana, other) : undefined}
      reverse={other ? f.relate(other, f.ana) : undefined}
      highlighted={highlighted}
      onChoose={onChoose}
    />,
  );
  return { ...f, onChoose };
}

describe('Relationship finder', () => {
  it('lists everyone else by name and reports the choice', async () => {
    const user = userEvent.setup();
    const { onChoose } = finder(null);
    const select = screen.getByRole('combobox', { name: 'Relationship to' });
    const options = [...(select as HTMLSelectElement).options].map((option) => option.text);
    expect(options).toEqual(['Choose person…', 'Loner', 'Luis', 'Pia', 'Rosa', 'Tom']);
    await user.selectOptions(select, 'Luis');
    expect(onChoose).toHaveBeenCalledWith('Luis');
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('describes the relationship both ways, through the common ancestor', () => {
    const f = cousins();
    finder(f.luis, true);
    const status = screen.getByRole('status');
    expect(status.textContent).toContain('Ana is Luis’s 1st cousin, through Rosa.');
    expect(status.textContent).toContain('Luis is Ana’s 1st cousin.');
    expect(status.textContent).toContain('The first is highlighted on the canvas.');
    expect(screen.getByRole('listitem').textContent).toBe(
      'Luis → parent (biological): Tom → mother (biological): Rosa → child (biological): Pia → daughter (biological): Ana',
    );
  });

  it('leaves out the ancestor when they are the other person, and clears the choice', async () => {
    const user = userEvent.setup();
    const f = cousins();
    const rosa = f.tree.people.find((p) => p.id === 'Rosa')!;
    const { onChoose } = finder(rosa);
    expect(screen.getByRole('status').textContent).toContain('Ana is Rosa’s granddaughter.');
    expect(screen.getByRole('status').textContent).toContain('Rosa is Ana’s grandmother.');
    expect(screen.getByRole('status').textContent).not.toContain('highlighted');
    await user.selectOptions(screen.getByRole('combobox'), 'Choose person…');
    expect(onChoose).toHaveBeenCalledWith(null);
  });

  it('says when there is no recorded path', () => {
    const f = cousins();
    finder(f.loner);
    expect(screen.getByRole('status').textContent).toBe(
      "No recorded family path between Ana and Loner. Unassigned connections don't count.",
    );
  });
});
