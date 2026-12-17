import { TestBed } from '@angular/core/testing';
import { GroupByListPreference } from './group-by-list-preference';

afterEach(() => {
  localStorage.clear();
  TestBed.resetTestingModule();
});

describe('GroupByListPreference (D33)', () => {
  it('is on by default', () => {
    expect(TestBed.inject(GroupByListPreference).on()).toBe(true);
  });

  it('is remembered on the device', () => {
    TestBed.inject(GroupByListPreference).set(false);
    TestBed.resetTestingModule();
    expect(TestBed.inject(GroupByListPreference).on()).toBe(false);
  });

  it('still works for this visit when storage is blocked', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    const preference = TestBed.inject(GroupByListPreference);
    preference.set(false);
    expect(preference.on()).toBe(false);
    vi.restoreAllMocks();
  });
});
