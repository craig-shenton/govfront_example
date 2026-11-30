import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  validatePersonalDetails,
  validatePreferences,
  validateSubmissionDetails
} from '../src/validation/formValidator.js';

describe('validatePersonalDetails', () => {
  it('accepts valid email contact details', () => {
    const result = validatePersonalDetails({
      fullName: 'Alex Taylor',
      email: 'alex.taylor@example.gov.uk',
      contactPreference: 'email'
    });

    assert.equal(result.isValid, true);
    assert.deepEqual(result.errorSummary, []);
    assert.equal(result.values.phoneNumber, '');
  });

  it('requires phone number when contact preference is phone', () => {
    const missingPhone = validatePersonalDetails({
      fullName: 'Alex Taylor',
      email: 'alex@example.com',
      contactPreference: 'phone',
      phoneNumber: ''
    });

    assert.equal(missingPhone.isValid, false);
    assert.equal(missingPhone.errors.phoneNumber, 'Enter your telephone number');
    assert.equal(missingPhone.errorSummary[0].href, '#phoneNumber');

    const withPhone = validatePersonalDetails({
      fullName: 'Alex Taylor',
      email: 'alex@example.com',
      contactPreference: 'phone',
      phoneNumber: '01632 960001'
    });

    assert.equal(withPhone.isValid, true);
    assert.equal(withPhone.values.phoneNumber, '01632 960001');
  });

  it('rejects missing fields and malformed email', () => {
    const result = validatePersonalDetails({
      fullName: '',
      email: 'not-an-email',
      contactPreference: 'invalid'
    });

    assert.equal(result.isValid, false);
    assert.equal(result.errorSummary.length, 3);
    assert.ok(result.errors.fullName);
    assert.ok(result.errors.email);
    assert.ok(result.errors.contactPreference);
  });
});

describe('validateSubmissionDetails', () => {
  const fixedToday = new Date(Date.UTC(2026, 10, 29)); // 2026-11-29

  it('accepts valid category, date, and summary', () => {
    const result = validateSubmissionDetails(
      {
        category: 'service-feedback',
        'eventDate-day': '15',
        'eventDate-month': '11',
        'eventDate-year': '2026',
        summary: 'Response times improved after the portal update.'
      },
      fixedToday
    );

    assert.equal(result.isValid, true);
    assert.equal(result.values.eventDate, '2026-11-15');
  });

  it('rejects impossible calendar dates and future dates', () => {
    const impossible = validateSubmissionDetails(
      {
        category: 'research-survey',
        'eventDate-day': '31',
        'eventDate-month': '02',
        'eventDate-year': '2026',
        summary: 'Valid length summary for testing.'
      },
      fixedToday
    );

    assert.equal(impossible.isValid, false);
    assert.equal(impossible.errors.eventDate, 'The date must be a real date');

    const future = validateSubmissionDetails(
      {
        category: 'research-survey',
        'eventDate-day': '01',
        'eventDate-month': '12',
        'eventDate-year': '2026',
        summary: 'Valid length summary for testing.'
      },
      fixedToday
    );

    assert.equal(future.isValid, false);
    assert.equal(future.errors.eventDate, 'The date must be today or in the past');
  });

  it('flags missing date parts individually', () => {
    const result = validateSubmissionDetails(
      {
        category: 'data-incident',
        'eventDate-day': '20',
        'eventDate-month': '',
        'eventDate-year': '2026',
        summary: 'Valid length summary for testing.'
      },
      fixedToday
    );

    assert.equal(result.isValid, false);
    assert.equal(result.errors.eventDate, 'The date must include a month');
    assert.deepEqual(result.errors.eventDateFields, {
      day: false,
      month: true,
      year: false
    });
  });

  it('enforces minimum summary length', () => {
    const result = validateSubmissionDetails(
      {
        category: 'general-enquiry',
        'eventDate-day': '20',
        'eventDate-month': '11',
        'eventDate-year': '2026',
        summary: 'Too short'
      },
      fixedToday
    );

    assert.equal(result.isValid, false);
    assert.equal(result.errors.summary, 'Summary must be 10 characters or more');
  });
});

describe('validatePreferences', () => {
  it('accepts valid topics array or single string plus declaration', () => {
    const single = validatePreferences({
      topics: 'accessibility',
      declarationConfirmed: 'yes'
    });
    assert.equal(single.isValid, true);
    assert.deepEqual(single.values.topics, ['accessibility']);

    const multi = validatePreferences({
      topics: ['accessibility', 'data-accuracy'],
      declarationConfirmed: ['_unchecked', 'yes']
    });
    assert.equal(multi.isValid, true);
    assert.deepEqual(multi.values.topics, ['accessibility', 'data-accuracy']);
  });

  it('requires at least one valid topic and declaration confirmation', () => {
    const result = validatePreferences({
      topics: ['unknown-topic'],
      declarationConfirmed: '_unchecked'
    });

    assert.equal(result.isValid, false);
    assert.ok(result.errors.topics);
    assert.ok(result.errors.declarationConfirmed);
  });
});
