import { expect, test, type Page } from '@playwright/test';
import {
  addFirstPerson,
  addRelative,
  detailsPanel,
  expectCounts,
  personCard,
  selectPerson as selectPersonCard,
  startTree,
} from './fixtures';

/** New relatives scroll the canvas, so bring every card into view before clicking one. */
async function selectPerson(page: Page, name: string) {
  await page.getByRole('button', { name: 'Fit tree' }).click();
  await selectPersonCard(page, name);
}

/** Bea → Ana (home, partnered with Eve) → Cal, Dee */
async function buildFamily(page: Page) {
  await startTree(page);
  await addFirstPerson(page, { firstName: 'Ana' });
  await addRelative(page, 'Parent', { firstName: 'Bea' });
  await selectPerson(page, 'Ana');
  await addRelative(page, 'Partner', { firstName: 'Eve' });
  await selectPerson(page, 'Ana');
  await addRelative(page, 'Child', { firstName: 'Cal' });
  await selectPerson(page, 'Ana');
  await addRelative(page, 'Child', { firstName: 'Dee' });
  await selectPerson(page, 'Ana');
  await detailsPanel(page).getByRole('button', { name: 'Set as home person' }).click();
  await expectCounts(page, 5, 4);
}

async function setBirthYear(page: Page, year: string) {
  const panel = detailsPanel(page);
  await panel.getByRole('combobox', { name: 'Born', exact: true }).selectOption('year');
  await panel.getByLabel('Born year').fill(year);
}

test('relates the selected person to anyone and highlights that path', async ({ page }) => {
  await buildFamily(page);
  await selectPerson(page, 'Dee');
  const panel = detailsPanel(page);
  await panel.getByRole('combobox', { name: 'Relationship to' }).selectOption({ label: 'Bea' });
  const answer = panel.locator('.relationship-answer');
  await expect(answer).toContainText('Dee is Bea’s grandchild.');
  await expect(answer).toContainText('Bea is Dee’s grandparent.');
  // The path to Bea replaces the path to the home person on the canvas.
  await expect(personCard(page, 'Ana')).toHaveClass(/on-kinship-path/);
  await expect(personCard(page, 'Bea')).toHaveClass(/on-kinship-path/);
  await expect(personCard(page, 'Cal')).not.toHaveClass(/on-kinship-path/);
  await expect(page.locator('.react-flow__edge.kinship-path')).toHaveCount(2);

  await selectPerson(page, 'Eve');
  await expect(panel.getByRole('combobox', { name: 'Relationship to' })).toHaveValue('');
  await panel.getByRole('combobox', { name: 'Relationship to' }).selectOption({ label: 'Bea' });
  await expect(answer).toContainText('Eve is Bea’s child-in-law.');
  await expect(answer).toContainText('Bea is Eve’s parent-in-law.');
});

test('relates two selected cards to each other', async ({ page }) => {
  await buildFamily(page);
  // A choice made for Dee alone doesn't carry over to a new pair of cards.
  await selectPerson(page, 'Dee');
  await detailsPanel(page)
    .getByRole('combobox', { name: 'Relationship to' })
    .selectOption({ label: 'Eve' });
  await selectPerson(page, 'Bea');
  // Dee was added last, so their card sits on top of Cal's.
  await personCard(page, 'Dee').click({ modifiers: ['Shift'] });
  const panel = detailsPanel(page);
  await expect(panel.getByRole('button', { name: 'Delete 2 selected people' })).toBeVisible();
  await expect(panel.locator('.relationship-answer')).toContainText('Bea is Dee’s grandparent.');
  await expect(personCard(page, 'Ana')).toHaveClass(/on-kinship-path/);
});

test('checks the tree and fixes or shows each problem', async ({ page }) => {
  await buildFamily(page);
  const toggle = page.getByRole('button', { name: /^Check tree/ });
  await expect(toggle).toHaveAccessibleName('Check tree');
  await setBirthYear(page, '1990');
  await selectPerson(page, 'Bea');
  await setBirthYear(page, '1800');
  // Bea's age is only incomplete, since her status is unknown; it isn't counted.
  await expect(toggle).toHaveAccessibleName('Check tree, 1 possible problem');

  await toggle.click();
  const check = page.getByRole('region', { name: 'Tree check' });
  await expect(check).toBeFocused();
  await expect(check.getByRole('status')).toHaveText('1 unlikely · 1 to tidy up');
  const old = check.getByRole('listitem').filter({ hasText: 'Bea would be at least' });
  await old.getByRole('button', { name: 'Mark deceased' }).click();
  await expect(old).toHaveCount(0);
  await expect(check.getByRole('status')).toHaveText('1 unlikely');
  await expect(detailsPanel(page).getByRole('combobox', { name: 'Status' })).toHaveValue(
    'deceased',
  );
  const young = check.getByRole('listitem').filter({ hasText: 'Bea was at least 189' });
  await expect(young.getByRole('button', { name: 'Show' })).toBeFocused();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(old).toHaveCount(1);

  await young.getByRole('button', { name: 'Show' }).click();
  await expect(detailsPanel(page).getByRole('heading', { name: 'Ana', exact: true })).toBeVisible();
  await expect(check).toBeVisible();

  await check.press('Escape');
  await expect(check).toBeHidden();
  await expect(toggle).toBeFocused();
  await expect(detailsPanel(page).getByRole('heading', { name: 'Ana', exact: true })).toBeVisible();
});
