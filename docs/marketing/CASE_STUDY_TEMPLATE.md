# Case study template

A case study is published only when the organizer has agreed in writing and has read the final text. Never invent a customer, a quote or a number. Every figure must come from the organizer or from ExhibitTix's own records for that event, and the page says which.

To add one: copy the shape in `src/content/caseStudies/types.ts` into a new file in `src/content/caseStudies/`, add it to `index.ts`, keep `status: "draft"` until the organizer approves, then set it to `published` with a `publishedOn` date and add its slug to `server/src/lib/publishedCaseStudies.ts`. A server test fails if the two lists differ.

## Checklist before publishing
- [ ] Written approval from the organizer (keep the email or message; note its date in `approvedOn`).
- [ ] Quote is word for word, with the speaker's name and role as they agreed.
- [ ] Each result has a source: "Organizer-reported" or "ExhibitTix records".
- [ ] No figure is rounded up or presented without the period it covers.
- [ ] Logo and photos used with permission.
