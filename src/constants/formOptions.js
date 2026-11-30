export const CONTACT_PREFERENCES = [
  { value: 'email', text: 'Email' },
  { value: 'phone', text: 'Telephone' },
  { value: 'post', text: 'Post' }
];

export const SUBMISSION_CATEGORIES = [
  {
    value: 'service-feedback',
    text: 'Service feedback',
    hint: 'Report how a public service performed or suggest an improvement'
  },
  {
    value: 'research-survey',
    text: 'User research response',
    hint: 'Share structured findings or participant observations'
  },
  {
    value: 'data-incident',
    text: 'Data quality or compliance issue',
    hint: 'Report missing, inaccurate, or delayed data records'
  },
  {
    value: 'general-enquiry',
    text: 'General data collection',
    hint: 'Submit any other structured information or supporting details'
  }
];

export const TOPIC_OPTIONS = [
  { value: 'accessibility', text: 'Accessibility and usability' },
  { value: 'processing-times', text: 'Processing times' },
  { value: 'data-accuracy', text: 'Data accuracy' },
  { value: 'guidance-clarity', text: 'Clarity of guidance' },
  { value: 'support-access', text: 'Access to support' }
];

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December'
];

/**
 * Look up the display label for an option value in a constant list.
 * @param {Array<{value: string, text: string}>} options
 * @param {string} value
 * @returns {string}
 */
export function getOptionLabel(options, value) {
  const match = options.find((option) => option.value === value);
  return match ? match.text : value || '';
}

/**
 * Format an ISO date string (YYYY-MM-DD) in GOV.UK style (e.g. "29 November 2026").
 * @param {string} isoDate
 * @returns {string}
 */
export function formatGovUkDate(isoDate) {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) {
    return isoDate || '';
  }
  const [year, month, day] = isoDate.split('-').map(Number);
  const monthName = MONTHS[month - 1];
  if (!monthName) {
    return isoDate;
  }
  return `${day} ${monthName} ${year}`;
}

/**
 * Format an ISO timestamp in readable UK style.
 * @param {string} isoTimestamp
 * @returns {string}
 */
export function formatTimestamp(isoTimestamp) {
  if (!isoTimestamp) {
    return '';
  }
  const date = new Date(isoTimestamp);
  if (Number.isNaN(date.getTime())) {
    return isoTimestamp;
  }
  return date.toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  });
}
