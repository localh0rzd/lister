import { TestBed } from '@angular/core/testing';
import { StartPage, START_PAGE_STORAGE_KEY } from './start-page';

describe('StartPage', () => {
  beforeEach(() => {
    localStorage.clear();
    TestBed.resetTestingModule();
  });

  it('defaults to Lists', () => {
    expect(TestBed.inject(StartPage).choice()).toBe('lists');
  });

  it.each([
    ['runs', 'runs'],
    [{ run: 'r1' }, 'run:r1'],
  ] as const)(
    'remembers %j and reads it back after a reload',
    (choice, stored) => {
      TestBed.inject(StartPage).setChoice(choice);
      expect(localStorage.getItem(START_PAGE_STORAGE_KEY)).toBe(stored);
      TestBed.resetTestingModule();
      expect(TestBed.inject(StartPage).choice()).toEqual(choice);
    },
  );

  it('forgets the stored value when Lists is chosen again', () => {
    const startPage = TestBed.inject(StartPage);
    startPage.setChoice('runs');
    startPage.setChoice('lists');
    expect(localStorage.getItem(START_PAGE_STORAGE_KEY)).toBeNull();
  });

  it('falls back to Lists for a value it does not know', () => {
    localStorage.setItem(START_PAGE_STORAGE_KEY, 'run:');
    expect(TestBed.inject(StartPage).choice()).toBe('lists');
  });

  it('follows a choice made in another tab', () => {
    const startPage = TestBed.inject(StartPage);
    window.dispatchEvent(
      new StorageEvent('storage', {
        key: START_PAGE_STORAGE_KEY,
        newValue: 'run:r2',
      }),
    );
    expect(startPage.choice()).toEqual({ run: 'r2' });
  });
});
