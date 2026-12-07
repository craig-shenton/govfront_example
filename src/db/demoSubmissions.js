const examples = [
  ['Amira Patel', 'service-feedback', 'The online form was easy to complete, but the confirmation email could explain the next steps.', 'guidance-clarity'],
  ['Rowan Ellis', 'research-survey', 'Participants using screen readers found the address lookup instructions difficult to follow.', 'accessibility'],
  ['Sofia Reed', 'data-incident', 'The November export contained duplicate records for the same application reference.', 'data-accuracy'],
  ['Morgan Clarke', 'general-enquiry', 'Shared revised opening hours for the local advice desk over the winter period.', 'support-access'],
  ['Elliot Brooks', 'service-feedback', 'The appointment reminder arrived on time and made it easy to reschedule.', 'processing-times'],
  ['Priya Shaw', 'research-survey', 'Six participants completed the form on mobile and asked for clearer guidance on optional fields.', 'guidance-clarity'],
  ['Sam Rivers', 'data-incident', 'Three items were missing from the daily export after a delayed upload.', 'data-accuracy'],
  ['Nina Ford', 'general-enquiry', 'Provided the monthly count of appointments and enquiries handled by the support team.', 'support-access'],
  ['Avery Bell', 'service-feedback', 'Keyboard navigation skipped the help link on the review page.', 'accessibility'],
  ['Jamie Quinn', 'research-survey', 'Participants wanted clearer wording about expected processing times.', 'processing-times'],
  ['Dara West', 'data-incident', 'The postcode column was blank in the December export.', 'data-accuracy'],
  ['Maya Finch', 'general-enquiry', 'Submitted attendance figures for the December community workshop.', 'support-access']
];

export const demoSubmissions = examples.map(([fullName, category, summary, topic], index) => ({
  fullName,
  email: fullName.toLowerCase().replace(' ', '.') + '@example.com',
  contactPreference: 'email',
  category,
  eventDate: new Date(Date.UTC(2026, 10, 24 + index)).toISOString().slice(0, 10),
  summary: 'DEMO-EXAMPLE. ' + summary,
  topics: [topic],
  declarationConfirmed: true
}));

export const demoDisruptionAnswers = {
  'personal-details': {
    fullName: 'Demo NHS reporter',
    email: 'nhs-reporter@example.com',
    contactPreference: 'email',
    phoneNumber: ''
  },
  'disruption-details': {
    serviceName: 'Demo appointments service',
    eventDateDay: '12',
    eventDateMonth: '11',
    eventDateYear: '2026',
    eventDate: '2026-11-12',
    impact: 'significant',
    summary: 'DEMO-EXAMPLE. A network outage delayed the appointment booking service.'
  }
};
