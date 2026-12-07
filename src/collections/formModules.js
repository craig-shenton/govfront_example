import {
  CONTACT_PREFERENCES,
  SUBMISSION_CATEGORIES,
  TOPIC_OPTIONS,
  formatGovUkDate,
  getOptionLabel
} from '../constants/formOptions.js';
import {
  validateEventDateParts,
  validatePersonalDetails,
  validatePreferences,
  validateSubmissionDetails
} from '../validation/formValidator.js';

const disruptionImpacts = [
  { value: 'limited', text: 'Some people were affected' },
  { value: 'significant', text: 'Many people were affected' },
  { value: 'service-unavailable', text: 'The service was unavailable' }
];

function textField(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function validateDisruptionDetails(body = {}) {
  const eventDateDay = textField(body['eventDate-day']);
  const eventDateMonth = textField(body['eventDate-month']);
  const eventDateYear = textField(body['eventDate-year']);
  const date = validateEventDateParts(eventDateDay, eventDateMonth, eventDateYear);
  const values = {
    serviceName: textField(body.serviceName),
    eventDateDay,
    eventDateMonth,
    eventDateYear,
    eventDate: date.isoDate,
    impact: textField(body.impact),
    summary: textField(body.summary)
  };
  const errors = {};
  const errorSummary = [];
  function addError(key, text, fieldId = key) {
    errors[key] = text;
    errorSummary.push({ text, href: `#${fieldId}` });
  }

  if (!values.serviceName) addError('serviceName', 'Enter the name of the affected service');
  else if (values.serviceName.length > 120) addError('serviceName', 'Service name must be 120 characters or fewer');

  if (date.error) {
    const field = ['day', 'month', 'year'].find(part => date.fields[part]);
    addError('eventDate', date.error, `eventDate-${field}`);
    errors.eventDateFields = date.fields;
  }

  if (!disruptionImpacts.some(({ value }) => value === values.impact)) {
    addError('impact', 'Select the impact of the disruption');
  }

  if (!values.summary) addError('summary', 'Describe what happened');
  else if (values.summary.length < 10 || values.summary.length > 1000) {
    addError('summary', 'Description must be between 10 and 1000 characters');
  }

  return { isValid: errorSummary.length === 0, values, errors, errorSummary };
}

function row(label, text, options = {}) {
  return {
    key: { text: label },
    value: { text: text || 'Not provided', ...options }
  };
}

function contactPreference({ contactPreference, phoneNumber }) {
  const label = getOptionLabel(CONTACT_PREFERENCES, contactPreference);
  return contactPreference === 'phone' && phoneNumber ? `${label} (${phoneNumber})` : label;
}

export const formModules = Object.freeze({
  'personal-details': {
    title: 'Your details',
    description: 'Name, email address and how to contact the person making the report.',
    template: 'personal-details.njk',
    options: { contactPreferences: CONTACT_PREFERENCES },
    validate: validatePersonalDetails,
    summary: values => [
      row('Full name', values.fullName),
      row('Email address', values.email),
      row('Contact preference', contactPreference(values))
    ]
  },
  'submission-details': {
    title: 'Submission details',
    description: 'Report category, date and a description of what happened.',
    template: 'submission-details.njk',
    options: { categories: SUBMISSION_CATEGORIES },
    validate: validateSubmissionDetails,
    summary: values => [
      row('Category', getOptionLabel(SUBMISSION_CATEGORIES, values.category)),
      row('Date of event or observation', formatGovUkDate(values.eventDate)),
      row('Summary', values.summary, { classes: 'app-pre-wrap' })
    ]
  },
  preferences: {
    title: 'Topics and declaration',
    description: 'Relevant topic areas and a declaration that the report is accurate.',
    template: 'preferences.njk',
    options: { topicOptions: TOPIC_OPTIONS },
    validate: validatePreferences,
    summary: values => [
      row('Topic areas', (values.topics || []).map(topic => getOptionLabel(TOPIC_OPTIONS, topic)).join(', ')),
      row('Declaration', values.declarationConfirmed ? 'Confirmed' : 'Not confirmed')
    ]
  },
  'disruption-details': {
    title: 'Disruption details',
    description: 'The affected service, when it was disrupted, the impact and what happened.',
    template: 'disruption-details.njk',
    options: { impacts: disruptionImpacts },
    validate: validateDisruptionDetails,
    summary: values => [
      row('Affected service', values.serviceName),
      row('Disruption date', formatGovUkDate(values.eventDate)),
      row('Impact', getOptionLabel(disruptionImpacts, values.impact)),
      row('What happened', values.summary, { classes: 'app-pre-wrap' })
    ]
  }
});

export function getAnswerSections(version, answers = {}) {
  return (version?.modules || [])
    .filter(moduleKey => Object.hasOwn(formModules, moduleKey) && answers?.[moduleKey])
    .map(moduleKey => ({
      moduleKey,
      title: formModules[moduleKey].title,
      rows: formModules[moduleKey].summary(answers[moduleKey])
    }));
}

export function renderFormStep(res, {
  moduleKey, position, total, collectionTitle, versionNumber, formAction, backLinkHref,
  returnTo, values = {}, errors = {}, errorSummary = [], preview = false, previewNextHref
}) {
  const formModule = formModules[moduleKey];
  return res.render(formModule.template, {
    ...formModule.options,
    pageTitle: formModule.title,
    currentSection: preview ? 'collections' : 'form',
    position,
    total,
    collectionTitle,
    versionNumber,
    formAction,
    backLinkHref,
    returnTo,
    values,
    errors,
    errorSummary,
    preview,
    previewNextHref
  });
}
