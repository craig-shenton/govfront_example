import {
  CONTACT_PREFERENCES,
  SUBMISSION_CATEGORIES,
  TOPIC_OPTIONS
} from '../constants/formOptions.js';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_PATTERN = /^[+\d\s().-]{7,25}$/;

const validContactValues = new Set(CONTACT_PREFERENCES.map((item) => item.value));
const validCategoryValues = new Set(SUBMISSION_CATEGORIES.map((item) => item.value));
const validTopicValues = new Set(TOPIC_OPTIONS.map((item) => item.value));

function trimString(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function normalizeMultiValue(value) {
  if (Array.isArray(value)) {
    return value.map(trimString).filter((item) => item && item !== '_unchecked');
  }
  const single = trimString(value);
  return single && single !== '_unchecked' ? [single] : [];
}

function buildErrorResult(values, fieldErrors, summaryOrder) {
  const errorSummary = summaryOrder
    .filter((entry) => fieldErrors[entry.key])
    .map((entry) => ({
      text: fieldErrors[entry.key],
      href: entry.href
    }));

  return {
    isValid: errorSummary.length === 0,
    values,
    errors: fieldErrors,
    errorSummary
  };
}

/**
 * Validate Step 1: Respondent personal details.
 * @param {Record<string, unknown>} body
 */
export function validatePersonalDetails(body = {}) {
  const values = {
    fullName: trimString(body.fullName),
    email: trimString(body.email),
    contactPreference: trimString(body.contactPreference),
    phoneNumber: trimString(body.phoneNumber)
  };

  const errors = {};

  if (!values.fullName) {
    errors.fullName = 'Enter your full name';
  } else if (values.fullName.length > 120) {
    errors.fullName = 'Full name must be 120 characters or fewer';
  }

  if (!values.email) {
    errors.email = 'Enter your email address';
  } else if (values.email.length > 254 || !EMAIL_PATTERN.test(values.email)) {
    errors.email = 'Enter an email address in the correct format, like name@example.com';
  }

  if (!values.contactPreference || !validContactValues.has(values.contactPreference)) {
    errors.contactPreference = 'Select how you would prefer to be contacted';
  }

  if (values.contactPreference === 'phone') {
    if (!values.phoneNumber) {
      errors.phoneNumber = 'Enter your telephone number';
    } else if (!PHONE_PATTERN.test(values.phoneNumber)) {
      errors.phoneNumber = 'Enter a telephone number, like 01632 960 001 or +44 808 157 0192';
    }
  } else {
    values.phoneNumber = '';
  }

  return buildErrorResult(values, errors, [
    { key: 'fullName', href: '#fullName' },
    { key: 'email', href: '#email' },
    { key: 'contactPreference', href: '#contactPreference' },
    { key: 'phoneNumber', href: '#phoneNumber' }
  ]);
}

/**
 * Validate GOV.UK date input parts (day, month, year) and ensure date is real and not in the future.
 */
export function validateEventDateParts(dayRaw, monthRaw, yearRaw, today = new Date()) {
  const missing = {
    day: !dayRaw,
    month: !monthRaw,
    year: !yearRaw
  };

  if (missing.day && missing.month && missing.year) {
    return {
      error: 'Enter the date the event or observation occurred',
      fields: { day: true, month: true, year: true },
      isoDate: ''
    };
  }

  if (missing.day || missing.month || missing.year) {
    const missingNames = [];
    if (missing.day) missingNames.push('day');
    if (missing.month) missingNames.push('month');
    if (missing.year) missingNames.push('year');
    return {
      error: `The date must include a ${missingNames.join(' and ')}`,
      fields: missing,
      isoDate: ''
    };
  }

  if (!/^\d{1,2}$/.test(dayRaw) || !/^\d{1,2}$/.test(monthRaw) || !/^\d{4}$/.test(yearRaw)) {
    return {
      error: 'The date must be a real date',
      fields: {
        day: !/^\d{1,2}$/.test(dayRaw),
        month: !/^\d{1,2}$/.test(monthRaw),
        year: !/^\d{4}$/.test(yearRaw)
      },
      isoDate: ''
    };
  }

  const day = Number(dayRaw);
  const month = Number(monthRaw);
  const year = Number(yearRaw);

  if (year < 1900) {
    return {
      error: 'Year must be 1900 or later',
      fields: { day: false, month: false, year: true },
      isoDate: ''
    };
  }

  const candidate = new Date(Date.UTC(year, month - 1, day));
  const isRealDate =
    candidate.getUTCFullYear() === year &&
    candidate.getUTCMonth() === month - 1 &&
    candidate.getUTCDate() === day;

  if (!isRealDate) {
    return {
      error: 'The date must be a real date',
      fields: { day: true, month: true, year: true },
      isoDate: ''
    };
  }

  const todayUtc = new Date(
    Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate())
  );
  if (candidate > todayUtc) {
    return {
      error: 'The date must be today or in the past',
      fields: { day: true, month: true, year: true },
      isoDate: ''
    };
  }

  const paddedMonth = String(month).padStart(2, '0');
  const paddedDay = String(day).padStart(2, '0');
  return {
    error: null,
    fields: { day: false, month: false, year: false },
    isoDate: `${year}-${paddedMonth}-${paddedDay}`
  };
}

/**
 * Validate Step 2: Submission details.
 * @param {Record<string, unknown>} body
 * @param {Date} [today]
 */
export function validateSubmissionDetails(body = {}, today = new Date()) {
  const day = trimString(body['eventDate-day']);
  const month = trimString(body['eventDate-month']);
  const year = trimString(body['eventDate-year']);

  const values = {
    category: trimString(body.category),
    eventDateDay: day,
    eventDateMonth: month,
    eventDateYear: year,
    eventDate: '',
    summary: trimString(body.summary)
  };

  const errors = {};

  if (!values.category || !validCategoryValues.has(values.category)) {
    errors.category = 'Select the category that best describes your submission';
  }

  const dateValidation = validateEventDateParts(day, month, year, today);
  if (dateValidation.error) {
    errors.eventDate = dateValidation.error;
    errors.eventDateFields = dateValidation.fields;
  } else {
    values.eventDate = dateValidation.isoDate;
  }

  if (!values.summary) {
    errors.summary = 'Enter a summary of your data or observation';
  } else if (values.summary.length < 10) {
    errors.summary = 'Summary must be 10 characters or more';
  } else if (values.summary.length > 1000) {
    errors.summary = 'Summary must be 1000 characters or fewer';
  }

  return buildErrorResult(values, errors, [
    { key: 'category', href: '#category' },
    { key: 'eventDate', href: '#eventDate-day' },
    { key: 'summary', href: '#summary' }
  ]);
}

/**
 * Validate Step 3: Topics and declaration.
 * @param {Record<string, unknown>} body
 */
export function validatePreferences(body = {}) {
  const topics = normalizeMultiValue(body.topics).filter((topic) =>
    validTopicValues.has(topic)
  );
  const declarationConfirmed = normalizeMultiValue(body.declarationConfirmed).includes('yes');

  const values = {
    topics,
    declarationConfirmed
  };

  const errors = {};

  if (topics.length === 0) {
    errors.topics = 'Select at least one topic area related to this submission';
  }

  if (!declarationConfirmed) {
    errors.declarationConfirmed =
      'Confirm that the information you have provided is accurate';
  }

  return buildErrorResult(values, errors, [
    { key: 'topics', href: '#topics' },
    { key: 'declarationConfirmed', href: '#declarationConfirmed' }
  ]);
}
