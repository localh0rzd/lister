import { TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { NewRunDialog } from './new-run-dialog';

async function render() {
  const close = vi.fn();
  TestBed.configureTestingModule({
    providers: [
      { provide: MAT_DIALOG_DATA, useValue: { title: '6 Dec' } },
      { provide: MatDialogRef, useValue: { close } },
    ],
  });
  const fixture = TestBed.createComponent(NewRunDialog);
  await fixture.whenStable();
  const element = fixture.nativeElement as HTMLElement;
  const submit = async () => {
    element.querySelector('form')?.dispatchEvent(new Event('submit'));
    await fixture.whenStable();
  };
  return { fixture, element, submit, close };
}

describe('NewRunDialog', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('starts with the suggested title and does not keep the run by default', async () => {
    const dialog = await render();

    await dialog.submit();

    expect(dialog.close).toHaveBeenCalledWith({
      title: '6 Dec',
      persistent: false,
    });
  });

  it('closes with the trimmed title and "Keep this run" when it is ticked', async () => {
    const dialog = await render();
    const input = dialog.element.querySelector('input') as HTMLInputElement;
    input.value = '  Groceries ';
    input.dispatchEvent(new Event('input'));
    (
      dialog.element.querySelector('input[type="checkbox"]') as HTMLElement
    ).click();
    await dialog.fixture.whenStable();

    await dialog.submit();

    expect(dialog.close).toHaveBeenCalledWith({
      title: 'Groceries',
      persistent: true,
    });
    expect(dialog.element.textContent).toContain('Keep this run');
  });

  it('ties the hint to the "Keep this run" checkbox for screen readers', async () => {
    const dialog = await render();
    const box = dialog.element.querySelector(
      'input[type="checkbox"]',
    ) as HTMLElement;
    const hint = dialog.element.querySelector(
      `#${box.getAttribute('aria-describedby')}`,
    );
    expect(hint?.textContent).toContain('A kept run stays');
  });
});
