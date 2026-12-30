export type WarmBriefSlug =
  | "nottingham"
  | "affinia"
  | "gpe"
  | "triodos"
  | "aig"
  | "nesi";

export type CardReaction = "spot_on" | "not_quite" | "different_priority";

export type CardResponseMode = "reaction" | "open_answer";

export type SendTimingTone = "ready" | "pre_call" | "hold";

export interface WarmBriefCard {
  id: string;
  tag: string;
  title: string;
  responseMode: CardResponseMode;
  leadLabel: string;
  leadText: string;
  hunchLabel?: string;
  hunchText?: string;
}

export interface WarmBriefSource {
  marker: string;
  label: string;
  url: string;
}

export interface WarmBriefStarterChip {
  intent: "Set us straight" | "Add context" | "Ask a question";
  prompt: string;
  reply: string;
  updatedBadge?: string;
  cardUpdate?: {
    cardId: string;
    reaction: CardReaction;
    note: string;
  };
  focusLabel?: string;
}

export interface WarmBriefFounderNotes {
  sendTimingBadge: string;
  sendTimingTone: SendTimingTone;
  cadenceSummary: string;
  breakfastStatus: string;
  topAngle: string;
  redactions: readonly string[];
  reminders: readonly string[];
}

export interface WarmBriefData {
  slug: WarmBriefSlug;
  recipientName: string;
  firstName: string;
  role: string;
  company: string;
  shortCompany: string;
  senderName: string;
  senderEmail: string;
  headline: string;
  openingPrimary: string;
  openingSecondary: string;
  cards: readonly WarmBriefCard[];
  sources: readonly WarmBriefSource[];
  chatOpeningMessage: string;
  starterChips: readonly WarmBriefStarterChip[];
  proofHeading: string;
  proofBody: string;
  sixWeekSteps: readonly {
    label: string;
    title: string;
    detail: string;
  }[];
  secondaryCloseCard: {
    eyebrow: string;
    body: string;
  } | null;
  allowWaypointMention?: boolean;
  founderNotes: WarmBriefFounderNotes;
}

const IT_CONSULTANCY_PROOF =
  "Before founding Committed Citizens, we worked with an IT consultancy where marketing had one set of numbers and the commercial team had another, so decisions went to whoever argued hardest. Another dashboard would not have fixed it. Getting both sides onto one shared view they would each defend did.";

const HOME_SECURITY_PROOF =
  "Before founding Committed Citizens, we worked with a home security company where sign-off and compliance held up personalised campaigns. Once we agreed one clear sign-off flow upfront, turnaround went from three weeks to six days.";

const DEFAULT_SIX_WEEK_STEPS = [
  {
    label: "Weeks 1–2",
    title: "See where time goes",
    detail: "Map where briefs, reporting, and sign-offs slow down on live work.",
  },
  {
    label: "Weeks 3–4",
    title: "Build one simple flow",
    detail: "Agree and shape one practical fix the team can actually stick with.",
  },
  {
    label: "Weeks 5–6",
    title: "Test it on live work",
    detail: "Run real requests through it, adjust anything clunky, and hand it over cleanly.",
  },
] as const;

export const WARM_BRIEFS: readonly WarmBriefData[] = [
  {
    slug: "nottingham",
    recipientName: "Pete Markey",
    firstName: "Pete",
    role: "Chief Communications & Marketing Officer",
    company: "University of Nottingham",
    shortCompany: "University of Nottingham",
    senderName: "Tim Burley",
    senderEmail: "tim@committedcitizens.co.uk",
    headline: "Making practical change stick during Future Nottingham 2",
    openingPrimary:
      "Pete, ahead of our call on Friday 8 January, we put together a short working picture from our July conversation and recent public updates.",
    openingSecondary:
      "As a quick reminder, we’re not here to do the University of Nottingham’s marketing. We support the teams that do the work, across team, process, tech, and data, so they can do the best work of their careers. Click any note below to sharpen it, or let us know what is top of the list for Q1.",
    cards: [
      {
        id: "fn2-turnaround",
        tag: "Public fact + Our hunch",
        title: "Moving from financial turnaround into three-year implementation",
        responseMode: "reaction",
        leadLabel: "What’s public",
        leadText:
          "University Council approved the Final Business Case for Future Nottingham 2 in October 2026, beginning a three-year implementation phase, followed in December by 2025/26 accounts showing a return from deficit to surplus and positive cash flow for the first time in four years.¹ ²",
        hunchLabel: "Our hunch",
        hunchText:
          "Shifting from stabilisation into multi-year institutional change puts huge pressure on communications and marketing to stay commercial, clear, and calm without burning out the team.",
      },
      {
        id: "changing-without-stopping",
        tag: "From our conversation + Our hunch",
        title: "Changing how the team works without stopping the day job",
        responseMode: "reaction",
        leadLabel: "From our conversation",
        leadText:
          "When we spoke in July, one theme stood out clearly: senior leaders know they need to modernise ways of working and make shared tools easier for busy teams to use, but day-to-day delivery leaves very little space to pause.",
        hunchLabel: "Our hunch",
        hunchText:
          "Fixing one visible workflow or reporting knot alongside business as usual builds far more confidence than a sweeping restructure.",
      },
      {
        id: "operational-drag",
        tag: "Open question",
        title: "Where is operational drag costing the most hours?",
        responseMode: "open_answer",
        leadLabel: "Open question",
        leadText:
          "Six months into the role, where is the biggest gap between what your teams are trying to do and how the underlying process, workflows, or data support them?",
      },
    ],
    sources: [
      {
        marker: "¹",
        label:
          "University of Nottingham, Future Nottingham 2 (FN2) Final Business Case approved by University Council, 1 October 2026",
        url: "https://www.nottingham.ac.uk/currentstudents/news/future-nottingham-2-fn2-final-business-case-approved-by-university-council",
      },
      {
        marker: "²",
        label:
          "University of Nottingham, Global reviews and financial statements (2025/26), 14 December 2026",
        url: "https://www.nottingham.ac.uk/fabs/finance/publications/global-reviews-and-financial-statements.aspx",
      },
    ],
    chatOpeningMessage:
      "If you’d like to add a bit of context ahead of our 8 January call, correct anything above, or ask how we work, just reply below. Anything you share goes straight to Tim.",
    starterChips: [
      {
        intent: "Set us straight",
        prompt:
          "Making shared workflows easier across our teams is the bigger priority right now, rather than new tools.",
        reply:
          "Thanks — I’ve updated the note above and marked shared workflows as the main focus ahead of Friday’s call. Which part of the directorate is feeling that friction most right now?",
        updatedBadge: "Updated Card 2 & focus",
        cardUpdate: {
          cardId: "changing-without-stopping",
          reaction: "not_quite",
          note: "Shared workflows across teams are the bigger priority right now, rather than new tools.",
        },
        focusLabel: "Shared workflows",
      },
      {
        intent: "Add context",
        prompt:
          "Our main Q1 focus is aligning recruitment, brand, and internal comms around FN2.",
        reply:
          "Helpful context — I’ve noted FN2 alignment across recruitment, brand, and internal comms so Tim and Ben can shape Friday’s 30 minutes around that rather than a generic catch-up.",
        updatedBadge: "Focus noted: FN2 alignment",
        focusLabel: "FN2 alignment across teams",
      },
      {
        intent: "Ask a question",
        prompt:
          "How do you work alongside a large team without disrupting delivery?",
        reply:
          "We start small — working with a handful of people on one real workflow or reporting knot alongside day-to-day delivery rather than asking everyone to stop for a restructure. Tim and Ben can walk through how that looks in practice on Friday.",
      },
    ],
    proofHeading: "Getting marketing and commercial onto one shared view",
    proofBody: IT_CONSULTANCY_PROOF,
    sixWeekSteps: DEFAULT_SIX_WEEK_STEPS,
    secondaryCloseCard: {
      eyebrow: "Confirmed call",
      body: "Looking forward to speaking on Friday 8 January at 9.30am.",
    },
    founderNotes: {
      sendTimingBadge: "Pre-call · 6–7 Jan",
      sendTimingTone: "pre_call",
      cadenceSummary:
        "Confirmed 1:1 regroup on Friday 8 January 2027 at 09:30 GMT. Tim was the last sender (23 Dec). Works well as a light 24–48 hour pre-read, or as a post-call working record.",
      breakfastStatus: "Declined 4 Feb 2027 London breakfast (22 Dec)",
      topAngle:
        "Making practical operational improvements stick alongside Future Nottingham 2 without disrupting delivery.",
      redactions: [
        "Adobe deal criticism (15% usage, 'making money off something for nothing', likely Microsoft migration).",
        "Internal team headcount & culture (282-person team, 2 on social, cameras-off all-hands attendance).",
        "Privately shared agency list (Manifesto for Growth, Leeds brand agency, Pink Orange, D to D).",
        "Internal CC note ('nod-and-move-on response' framing) and December VC pay / job-cut press headlines.",
      ],
      reminders: [
        "Card 2 and Chip 1 softened so Pete can forward to his Vice-Chancellor or IT team without hinting at Adobe remarks.",
        "Warm List note citing September as last contact is outdated — active December emails and confirmed 8 Jan call.",
        "He wrote 'already out that evening' when declining the 4 Feb breakfast (likely misread as dinner); no need to push it on the brief.",
      ],
    },
  },
  {
    slug: "affinia",
    recipientName: "Nicki Ramsbottom",
    firstName: "Nicki",
    role: "Director of Marketing",
    company: "Affinia",
    shortCompany: "Affinia",
    senderName: "Tim Burley",
    senderEmail: "tim@committedcitizens.co.uk",
    headline: "Keeping marketing clear while the firm keeps growing",
    openingPrimary:
      "Nicki, it was great to speak in September, and sorry we missed you at The Ivy Club in November.",
    openingSecondary:
      "As a quick reminder, we’re not here to do Affinia’s marketing. We support the teams that do the work, across team, process, tech, and data, so they can do the best work of their careers. Following your recent acquisitions, we put together a short working picture of where things seem to sit. Parts of it will have moved on since autumn. Click any note below to sharpen it, or reply directly with how things look now.",
    cards: [
      {
        id: "integrating-teams",
        tag: "Public fact + From our conversation",
        title: "Integrating acquired teams at pace",
        responseMode: "reaction",
        leadLabel: "What’s public & from our call",
        leadText:
          "Affinia has grown rapidly into a UK Top 20 firm of around 1,600 colleagues across 33 offices following the UHY Hacker Young and Wilson Partners deals in 2026.¹ ² When we spoke in September, bringing multiple marketing teams, systems, and ways of working into one joined-up operating model sounded like a live priority.",
        hunchLabel: "Our hunch",
        hunchText:
          "The hardest part is rarely drawing the new structure on paper, it is agreeing how briefs, approvals, and regional requests actually flow once everyone is under one roof.",
      },
      {
        id: "shared-view-bd",
        tag: "Public fact + Our hunch",
        title: "One shared view between marketing and business development",
        responseMode: "reaction",
        leadLabel: "What’s public",
        leadText:
          "With more than 25,000 clients across tax, audit, corporate finance, and advisory, cross-selling across newly combined offices is a clear prize.³",
        hunchLabel: "Our hunch",
        hunchText:
          "When newly combined firms run different reporting habits and CRM routines, marketing and commercial teams end up debating whose numbers to trust rather than acting on them.",
      },
      {
        id: "practical-ai",
        tag: "Open question",
        title: "Where practical AI saves hours right now",
        responseMode: "open_answer",
        leadLabel: "What’s public & open question",
        leadText:
          "Affinia’s Wilson Partners announcement notes continued investment in shared technology platforms and embracing technology responsibly, while RedBird Capital Partners pointed to deploying AI across the company.¹ ⁴ Where is your team seeing genuine hours saved in day-to-day marketing work, and where is new tooling still creating extra review drag?",
      },
    ],
    sources: [
      {
        marker: "¹",
        label: "Affinia, Welcoming Wilson Partners to Affinia, 6 August 2026",
        url: "https://www.affinia.co.uk/resources/news/welcoming-wilson-partners-to-affinia/",
      },
      {
        marker: "²",
        label:
          "Affinia, The next phase of growth: Affinia combines with UHY Hacker Young offices, 4 February 2026",
        url: "https://www.affinia.co.uk/resources/news/the-next-phase-of-growth-affinia-combines-with-uhy-hacker-young-offices/",
      },
      {
        marker: "³",
        label:
          "AccountingWEB, Affinia buys Wilson Partners in landmark PE deal, 6 August 2026",
        url: "https://www.accountingweb.co.uk/practice/general-practice/affinia-buys-wilson-partners-in-landmark-pe-deal",
      },
      {
        marker: "⁴",
        label:
          "Affinia, Affinia takes the next step in growth journey with RedBird Capital Partners, 20 April 2026",
        url: "https://www.affinia.co.uk/resources/news/affinia-takes-the-next-step-in-growth-journey/",
      },
    ],
    chatOpeningMessage:
      "If you’d like to add a bit of context on how Affinia’s team is set up now, correct anything above, or ask how we work, just reply below. Anything you share goes straight to Tim.",
    starterChips: [
      {
        intent: "Set us straight",
        prompt:
          "The team structure is settled now, getting firm-wide CRM habits working is the bigger headache.",
        reply:
          "Good to know — I’ve updated the first note above and marked CRM adoption as the bigger focus. Where is the day-to-day friction showing up most across offices right now?",
        updatedBadge: "Updated Card 1 & focus",
        cardUpdate: {
          cardId: "integrating-teams",
          reaction: "not_quite",
          note: "Team structure is settled now — firm-wide CRM habits are the bigger headache.",
        },
        focusLabel: "Firm-wide CRM habits",
      },
      {
        intent: "Add context",
        prompt:
          "Our main Q1 priority is building a clean onboarding playbook for new acquisitions.",
        reply:
          "That makes a lot of sense at your pace of growth. I’ve noted acquisition onboarding as the Q1 focus for Tim. Which part of onboarding new practices takes the most manual effort today?",
        updatedBadge: "Focus noted: Acquisition onboarding",
        focusLabel: "Acquisition onboarding playbook",
      },
      {
        intent: "Ask a question",
        prompt: "How do you usually work with a team like ours?",
        reply:
          "We work alongside your team on one practical operational knot rather than taking over marketing. If you’d like to explore scope or revisit a Waypoint session, Tim can suggest a quick 30-minute slot.",
      },
    ],
    proofHeading: "Getting marketing and commercial onto one shared view",
    proofBody: IT_CONSULTANCY_PROOF,
    sixWeekSteps: DEFAULT_SIX_WEEK_STEPS,
    secondaryCloseCard: {
      eyebrow: "London CMO Breakfast",
      body: "If your diary opens up for our London CMO Breakfast at The Ivy Club on Thursday 4 February, we would still love to hold you a seat.",
    },
    allowWaypointMention: true,
    founderNotes: {
      sendTimingBadge: "Send now · w/c 5 Jan",
      sendTimingTone: "ready",
      cadenceSummary:
        "2 unanswered emails since her warm 17 Nov reply (Tim on 24 Nov and 22 Dec). Tim was the most recent sender — no founder conflict.",
      breakfastStatus:
        "Invited to 4 Feb 2027 London breakfast (22 Dec); missed 19 Nov due to diary mix-up",
      topAngle:
        "Bringing acquired marketing teams (Affinia, UHY, Wilson Partners) and BD onto one shared operating model.",
      redactions: [
        "Five inherited marketing/BD directors needing rationalisation; uneven capability among inherited staff.",
        "BD function separation under new BD director (Joe) reporting to incoming Chief Growth Officer.",
        "Unannounced Omnicom brand project ('not all brands win') and sensitive Oct staff events.",
        "Candid CRM remark ('~1,400 of 1,600 staff are accountants who have never used a CRM').",
        "Internal CRM labels ('Stuck Operator', 'fence-sitter').",
      ],
      reminders: [
        "Post-Omnicom brand decision confirmed still not public as at 30 Dec 2026 — keep strictly out of prospect copy.",
        "Fairhurst Accountants (Nov 2026) omitted from Part 2 footnotes pending an official Affinia release.",
        "Waypoint mention allowed here only because Tim explicitly introduced it to Nicki on 24 Nov 2026.",
      ],
    },
  },
  {
    slug: "gpe",
    recipientName: "Miranda Bateman",
    firstName: "Miranda",
    role: "Marketing Lead",
    company: "GPE (Great Portland Estates plc)",
    shortCompany: "GPE",
    senderName: "Tim Burley",
    senderEmail: "tim@committedcitizens.co.uk",
    headline: "Turning a sensible AI plan into hours back quickly",
    openingPrimary:
      "Miranda, it was great to meet you at The Ivy Club in November and to read your early thinking on AI for the team.",
    openingSecondary:
      "As a quick reminder, we’re not here to do GPE’s marketing. We support the teams that do the work, across team, process, tech, and data, so they can do the best work of their careers. Rather than sending another email into a busy January inbox, we put together a short working picture below. Click any note to sharpen it, or tell us where things have landed.",
    cards: [
      {
        id: "flex-growth",
        tag: "Public fact + Our hunch",
        title: "Supporting rapid Flex growth with a lean team",
        responseMode: "reaction",
        leadLabel: "What’s public",
        leadText:
          "GPE’s half-year results to September 2026 showed Fully Managed services income rising to £16.7m and the committed Flex portfolio reaching 598,000 sq ft (28.3% of the office portfolio).¹",
        hunchLabel: "Our hunch",
        hunchText:
          "Supporting a faster, more service-led Flex offer across Central London puts real pressure on a lean marketing team’s day-to-day capacity.",
      },
      {
        id: "first-practical-fix",
        tag: "From our conversation + Public fact",
        title: "Moving faster from plan to first practical fix",
        responseMode: "reaction",
        leadLabel: "From our conversation & what’s public",
        leadText:
          "When you shared your draft AI plan in October, the fundamentals were clear: keeping people accountable and proving value before scaling.",
        hunchLabel: "Our hunch",
        hunchText:
          "Multi-phase roadmaps often stall when a lean team is busy supporting live schemes such as Soho Square.² Picking one high-friction workflow and fixing it in six weeks usually builds far more momentum, and frees up hours for the higher-value brand and leasing work.",
      },
      {
        id: "time-saved",
        tag: "Open question",
        title: "What would you do with the time saved?",
        responseMode: "open_answer",
        leadLabel: "Open question",
        leadText:
          "If your team got a full day a week back from routine production, reporting, or approvals in Q1, where would you point that time first across Fully Managed, brand, or upcoming developments?",
      },
    ],
    sources: [
      {
        marker: "¹",
        label:
          "Great Portland Estates plc, Half Year Results 2026 (with appendices), 19 November 2026",
        url: "https://www.gpe.co.uk/media/femdiujq/half-year-results-2026-with-appendices.pdf",
      },
      {
        marker: "²",
        label:
          "Great Portland Estates plc, Another strong half-year performance (Half Year Results 2026), 19 November 2026",
        url: "https://www.gpe.co.uk/news-media/news/2026/another-strong-half-year-performance/",
      },
    ],
    chatOpeningMessage:
      "If you’d like to add a bit of context on how GPE’s marketing team is set up for early 2027, correct anything above, or ask how we work, just reply below. Anything you share goes straight to Tim.",
    starterChips: [
      {
        intent: "Set us straight",
        prompt:
          "Getting reporting and data tidy comes before any AI workflow fix for us.",
        reply:
          "Fair point — I’ve updated the second note above and marked reporting and data foundations as the priority. Which recurring report or data gap eats the most time each month?",
        updatedBadge: "Updated Card 2 & focus",
        cardUpdate: {
          cardId: "first-practical-fix",
          reaction: "not_quite",
          note: "Reporting and data foundations need tidying before any AI workflow fix.",
        },
        focusLabel: "Reporting & data foundations",
      },
      {
        intent: "Add context",
        prompt:
          "Our main Q1 priority is supporting Fully Managed leasing without burning out the team.",
        reply:
          "That makes complete sense given how fast Fully Managed is scaling. I’ve noted that for Tim — which single recurring workflow is taking the most hours right now?",
        updatedBadge: "Focus noted: Fully Managed capacity",
        focusLabel: "Fully Managed leasing capacity",
      },
      {
        intent: "Ask a question",
        prompt: "How do you usually work with a lean team like ours?",
        reply:
          "We keep things deliberately light — picking one recurring workflow that’s eating the most hours and fixing it alongside your day job in six weeks, rather than launching a heavy programme. Tim would happily grab a quiet 30 minutes in January whenever suits.",
      },
    ],
    proofHeading: "How this looked in another regulated business",
    proofBody: HOME_SECURITY_PROOF,
    sixWeekSteps: DEFAULT_SIX_WEEK_STEPS,
    secondaryCloseCard: null,
    founderNotes: {
      sendTimingBadge: "Hold · w/c 12 Jan",
      sendTimingTone: "hold",
      cadenceSummary:
        "Only 1 unanswered email (Tim on 9 Dec replying to her 8 Dec note). Let the first week back breathe after a tough December.",
      breakfastStatus:
        "Attended 19 Nov 2026 London breakfast; prefer 1:1 follow-up",
      topAngle:
        "Condensing her AI marketing plan into one practical six-week fix for a lean team supporting rapid Flex growth.",
      redactions: [
        "8 Dec staffing disclosure ('completely swamped given the recent departure of team members').",
        "HY26 15%+ administrative cost-saving target (public, but intentionally omitted so it doesn't feel raw).",
        "Chatham House content from the 19 Nov 2026 London CMO Breakfast.",
        "Internal CC critiques of her draft strategy ('academic', '1–2 people, more hand-holding needed').",
        "Pricing figure (£32k for a 6-week build) from Tim's 9 Dec email.",
      ],
      reminders: [
        "Warm List date (~15 Dec) was actually 9 Dec 2026.",
        "No public GPE bio URL lists Miranda's role (verified from her email signature).",
        "If she mentions capacity constraints, acknowledge calmly without probing on staffing.",
      ],
    },
  },
  {
    slug: "triodos",
    recipientName: "Zoe Ruthven",
    firstName: "Zoe",
    role: "Group Head of Brand & Marketing",
    company: "Triodos Bank",
    shortCompany: "Triodos Bank",
    senderName: "Tim Burley",
    senderEmail: "tim@committedcitizens.co.uk",
    headline: "Making the new operating model work across Group and local markets",
    openingPrimary:
      "Zoe, it was lovely to meet you in Bristol in November, and we know the run-up to Christmas between the UK and the Netherlands has been full-on.",
    openingSecondary:
      "As a quick reminder, we’re not here to do Triodos Bank’s marketing. We support the teams that do the work, across team, process, tech, and data, so they can do the best work of their careers. We put together a short outside-in picture from Triodos’s 2026 updates. Click any note below to sharpen it, or let us know how things look as you head into the new year.",
    cards: [
      {
        id: "fit-for-impact",
        tag: "Public fact + Our hunch",
        title: "Landing Fit for Impact inside brand and marketing",
        responseMode: "reaction",
        leadLabel: "What’s public",
        leadText:
          "Triodos Bank’s 2026 Half Year Results confirmed that Fit for Impact is on schedule, with a redesigned operating model built around end-to-end customer journeys and multidisciplinary teams now operational.¹",
        hunchLabel: "Our hunch",
        hunchText:
          "Moving to a new operating model on paper is only half the job; the harder part is making day-to-day briefs, brand standards, and local commercial requests flow cleanly between Group Head Office and country teams.",
      },
      {
        id: "cost-discipline",
        tag: "Public fact + Our hunch",
        title: "Doing distinctive work within tighter cost discipline",
        responseMode: "reaction",
        leadLabel: "What’s public",
        leadText:
          "Through Fit for Impact, Triodos is targeting EUR 25–30m in annual cost savings and aiming for the lower end of a 70–75% cost-to-income ratio by the end of 2028.¹ ²",
        hunchLabel: "Our hunch",
        hunchText:
          "Protecting a principled, distinctive brand across multiple European markets while tightening operating costs usually comes down to stripping out duplicated effort and slow sign-off loops.",
      },
      {
        id: "responsible-ai",
        tag: "Open question",
        title: "Responsible AI without losing the Triodos voice",
        responseMode: "open_answer",
        leadLabel: "What’s public & open question",
        leadText:
          "The half-year update highlights investment in digitalisation and the responsible use of AI.¹ In brand and marketing specifically, where could practical AI save your teams real hours in 2027 without compromising Triodos’s tone, ethics, or regulatory standards?",
      },
    ],
    sources: [
      {
        marker: "¹",
        label: "Triodos Bank, 2026 Half Year Results, 13 August 2026",
        url: "https://www.triodos.co.uk/press-releases/2026/triodos-bank-half-year-results-2026",
      },
      {
        marker: "²",
        label: "Triodos Bank, 2025 Annual Results, 12 March 2026",
        url: "https://www.triodos.com/en/press-releases/2026/2025-annual-results",
      },
    ],
    chatOpeningMessage:
      "If you’d like to add a bit of context on how Group Brand & Marketing is set up for 2027, correct anything above, or ask how we work, just reply below. Anything you share goes straight to Tim.",
    starterChips: [
      {
        intent: "Set us straight",
        prompt:
          "Aligning Group and country priorities is the real knot, not sign-off speed.",
        reply:
          "That’s a useful correction — I’ve updated the second note above and noted Group-to-country alignment as the focus. Is that showing up mostly in planning, briefs, or local campaign adaptation?",
        updatedBadge: "Updated Card 2 & focus",
        cardUpdate: {
          cardId: "cost-discipline",
          reaction: "not_quite",
          note: "Aligning Group and country priorities is the real knot, rather than sign-off speed.",
        },
        focusLabel: "Group & country alignment",
      },
      {
        intent: "Add context",
        prompt:
          "Our main 2027 priority is helping multidisciplinary teams work smoothly with brand.",
        reply:
          "I’ve noted that for Tim — keeping distinctive brand standards clear without slowing multidisciplinary teams is a common tension after an operating-model shift. Where are the handoffs currently getting stuck?",
        updatedBadge: "Focus noted: Multidisciplinary brand handoffs",
        focusLabel: "Multidisciplinary teams & brand",
      },
      {
        intent: "Ask a question",
        prompt: "How do you usually work with a multi-market team like ours?",
        reply:
          "We start by looking closely at one recurring point of friction across Group and local teams, then testing one simple way of working on live work. Tim would happily arrange a quiet 30-minute catch-up in Bristol or online whenever January eases up.",
      },
    ],
    proofHeading: "How this looked in another regulated business",
    proofBody: HOME_SECURITY_PROOF,
    sixWeekSteps: DEFAULT_SIX_WEEK_STEPS,
    secondaryCloseCard: null,
    founderNotes: {
      sendTimingBadge: "Hold · Align with Ben",
      sendTimingTone: "hold",
      cadenceSummary:
        "3+ unanswered touches since 10 Nov (Ben 10 Nov, Tim 11 Nov, Ben 1 Dec OOO, Tim 11 Dec OOO, Ben 18 Dec). Wait for any early-Jan reply to Ben and align on who sends next.",
      breakfastStatus:
        "Attended 10 Nov 2026 Bristol breakfast; prefer 1:1 follow-up",
      topAngle:
        "Making the new Fit for Impact multidisciplinary operating model work cleanly across Group and country brand teams.",
      redactions: [
        "All Chatham House content from the 10 Nov 2026 Bristol CMO Breakfast.",
        "Internal CC emails & Granola commentary (Suzannah's 11 Nov note, Ben's 11 Nov note, 'therapist in Billions', 'dominates group settings', 1 Dec Netherlands joke).",
        "11 Dec out-of-office boilerplate ('not looking to make any changes to the organisations we currently work with').",
      ],
      reminders: [
        "No longer on UK Executive Team (confirmed by Tim, 30 Dec 2026).",
        "Keep her OOO agency-freeze boilerplate in mind before positioning CC as a consultancy.",
        "Copy Ella-Rose Bazley-Jackson only if Zoe asks for diary support.",
      ],
    },
  },
  {
    slug: "aig",
    recipientName: "Ben Buckton",
    firstName: "Ben",
    role: "Chief Marketing & Communications Officer, AIG International",
    company: "AIG International",
    shortCompany: "AIG International",
    senderName: "Tim Burley",
    senderEmail: "tim@committedcitizens.co.uk",
    headline: "Making global consistency and AI tools work in every market",
    openingPrimary:
      "Ben, thanks again for lunch in December — it was great to catch up in person ahead of seeing you at The Ivy Club in February.",
    openingSecondary:
      "As a quick reminder, we’re not here to do AIG’s marketing. We support the teams that do the work, across team, process, tech, and data, so they can do the best work of their careers. We put together a short working picture of where the international marketing questions seem to sit going into 2027. Click any note below to sharpen it, or tell us what has shifted.",
    cards: [
      {
        id: "international-growth",
        tag: "Public fact + Our hunch",
        title: "Growing international demand alongside fresh leadership",
        responseMode: "reaction",
        leadLabel: "What’s public",
        leadText:
          "In Q3 2026, AIG’s International Commercial net premiums written grew 13% year-on-year to $2,387m, alongside newer leadership across International Commercial and Global Personal Insurance.¹ ² ³",
        hunchLabel: "Our hunch",
        hunchText:
          "Stronger momentum across regions and fresh executive priorities usually increase the volume and urgency of local requests landing on an international marketing team.",
      },
      {
        id: "ai-hours-saved",
        tag: "From our conversation + Our hunch",
        title: "Turning new marketing and AI tools into real hours saved",
        responseMode: "reaction",
        leadLabel: "From our conversation",
        leadText:
          "When we spoke in August, landing new marketing and AI tools across very different international teams sounded like a major piece of change management.",
        hunchLabel: "Our hunch",
        hunchText:
          "Tool rollouts often stop at licences and training; the real payoff comes when one or two high-volume workflows are redesigned around the tools so busy local marketers actually get hours back.",
      },
      {
        id: "global-vs-local",
        tag: "Open question",
        title: "Global narrative vs. local market reality",
        responseMode: "open_answer",
        leadLabel: "Open question",
        leadText:
          "As you move from a historically federated setup toward global consistency with local accountability, where is the sharpest friction right now: intake and prioritisation, local adaptation, or getting consistent sign-off across regulated markets?",
      },
    ],
    sources: [
      {
        marker: "¹",
        label:
          "American International Group, Inc., Third Quarter 2026 Financial Results Presentation, 4 November 2026",
        url: "https://www.aig.com/content/dam/aig/america-canada/us/documents/investor-relations/financial-result-presentation/aig-financial-results-presentation-3q26.pdf",
      },
      {
        marker: "²",
        label:
          "American International Group, Inc., AIG Appoints Adam Clifford, CEO, International Commercial Insurance, 16 December 2025",
        url: "https://aig.gcs-web.com/node/57306/pdf",
      },
      {
        marker: "³",
        label:
          "American International Group, Inc., AIG Appoints Sierra Signorelli CEO of Americas and Global Personal Insurance, 21 September 2026",
        url: "https://aig.gcs-web.com/news-releases/news-release-details/aig-appoints-sierra-signorelli-ceo-americas-and-global-personal/",
      },
    ],
    chatOpeningMessage:
      "If you’d like to add a bit of context on how AIG International’s marketing team is set up for 2027, correct anything above, or ask how we work, just reply below. Anything you share goes straight to Tim.",
    starterChips: [
      {
        intent: "Set us straight",
        prompt:
          "Intake and stakeholder prioritisation is a bigger headache than tool adoption.",
        reply:
          "Got it — I’ve updated the second note above and marked intake and prioritisation as the focus. We can happily compare notes for five minutes before or after the 4 February breakfast.",
        updatedBadge: "Updated Card 2 & focus",
        cardUpdate: {
          cardId: "ai-hours-saved",
          reaction: "not_quite",
          note: "Intake and stakeholder prioritisation is a bigger headache than tool adoption.",
        },
        focusLabel: "Intake & prioritisation",
      },
      {
        intent: "Add context",
        prompt:
          "Our main 2027 priority is building repeatable workflows for smaller country teams.",
        reply:
          "That makes a lot of sense where local capacity varies sharply by market. I’ve noted that for Tim — is there a pilot market you’re thinking about starting with?",
        updatedBadge: "Focus noted: Smaller country workflows",
        focusLabel: "Smaller country team workflows",
      },
      {
        intent: "Ask a question",
        prompt: "How do you usually work with an international team like ours?",
        reply:
          "We start with one practical bottleneck — often in a single region or pilot market — and build a clear way of working that smaller local teams can actually adopt without heavy central policing.",
      },
    ],
    proofHeading: "How this looked in another regulated business",
    proofBody: HOME_SECURITY_PROOF,
    sixWeekSteps: DEFAULT_SIX_WEEK_STEPS,
    secondaryCloseCard: {
      eyebrow: "London CMO Breakfast",
      body: "Looking forward to seeing you at The Ivy Club on Thursday 4 February.",
    },
    founderNotes: {
      sendTimingBadge: "Hold · Post-4 Feb",
      sendTimingTone: "hold",
      cadenceSummary:
        "Had lunch on 11 Dec and confirmed for 4 Feb 2027 London breakfast (Ben Scoggins sent the 14 Dec confirmation reply). Better saved for post-breakfast follow-up; align with Ben first if sending earlier.",
      breakfastStatus: "Confirmed for 4 Feb 2027 London breakfast (14 Dec)",
      topAngle:
        "Making new marketing and AI tools stick across international markets without tick-box adoption.",
      redactions: [
        "Candid team assessment ('severely under-resourced', 'capability and quality are patchy', TDC constraints).",
        "Unannounced martech stack specifics (Copilot 365 timeline, Adobe Express/Firefly, WPP Open, SFMC, web re-architecture).",
        "Internal framing risk ('AI enablement is a marketing-function focus, not yet an org-wide priority').",
        "Tim's 17 Sep private email note and Ben Buckton's home town (Teignmouth).",
      ],
      reminders: [
        "Optional copy tweak before sending: swap '$2,387m' to 'nearly $2.4bn' if you want a less spreadsheet-like read.",
        "Optional proof swap if you have a real global/multi-market B2B or insurance story.",
        "Exact market count varies (40 in call vs 45+ online) — omitted deliberately.",
      ],
    },
  },
  {
    slug: "nesi",
    recipientName: "Rich Lawrence",
    firstName: "Rich",
    role: "Group Marketing Director",
    company: "New England Seafood International",
    shortCompany: "New England Seafood",
    senderName: "Tim Burley",
    senderEmail: "tim@committedcitizens.co.uk",
    headline: "Building the marketing engine under new ownership",
    openingPrimary:
      "Rich, it has been a busy few months since we spoke in July, not least the move into Sojitz in October.",
    openingSecondary:
      "As a quick reminder, we’re not here to do New England Seafood’s marketing. We support the teams that do the work, across team, process, tech, and data, so they can do the best work of their careers. We put together a short working picture of where the operational questions might sit now. Click any note below to sharpen it, or tell us how priorities have shifted.",
    cards: [
      {
        id: "sojitz-ownership",
        tag: "Public fact + Our hunch",
        title: "New owners, bigger European ambition",
        responseMode: "reaction",
        leadLabel: "What’s public",
        leadText:
          "Sojitz Corporation’s acquisition of Sealaska Foods International Holdings in October 2026 positions NESI as a strategic European hub, with a stated focus on higher value-added lines such as ready-to-eat, ready-to-heat, and sushi across the UK and Europe.¹",
        hunchLabel: "Our hunch",
        hunchText:
          "Fresh ownership usually brings new commercial opportunities and reporting expectations at the exact moment a lean marketing team is trying to keep UK retail delivery moving.",
      },
      {
        id: "team-and-agency",
        tag: "From our conversation + Our hunch",
        title: "Team shape and the agency vs. in-house split",
        responseMode: "reaction",
        leadLabel: "From our conversation",
        leadText:
          "When we spoke in the summer, turning your brand strategy into a clear roadmap for team shape, content production, and where external creative partners add the most value was front of mind.",
        hunchLabel: "Our hunch",
        hunchText:
          "The biggest hours drain for growing food brands is paying senior talent or creative agencies to handle routine adaptations instead of building one simple, repeatable flow.",
      },
      {
        id: "ai-earns-keep",
        tag: "Open question",
        title: "Where AI actually earns its keep",
        responseMode: "open_answer",
        leadLabel: "Open question",
        leadText:
          "If you are building a lean marketing team for 2027, which parts of content planning, retail support, or campaign production would you happily automate first, and which parts must stay firmly human?",
      },
    ],
    sources: [
      {
        marker: "¹",
        label:
          "Sojitz Corporation, Sojitz Acquires Leading U.K. Seafood Processor to Expand Global Seafood Business, 2 October 2026",
        url: "https://www.sojitz.com/en/news/article/20261002.html",
      },
    ],
    chatOpeningMessage:
      "If you’d like to add a bit of context on how New England Seafood’s team is set up post-acquisition, correct anything above, or ask how we work, just reply below. Anything you share goes straight to Tim.",
    starterChips: [
      {
        intent: "Set us straight",
        prompt:
          "Sojitz has kept us focused on UK retail first, team shape is the immediate question.",
        reply:
          "Thanks — I’ve updated the first note above and noted team shape as the immediate focus. Tim would happily grab a short 30-minute call in January if turning that into a practical sequence would help.",
        updatedBadge: "Updated Card 1 & focus",
        cardUpdate: {
          cardId: "sojitz-ownership",
          reaction: "not_quite",
          note: "Sojitz focus is UK retail first — team shape is the immediate question.",
        },
        focusLabel: "Team shape",
      },
      {
        intent: "Add context",
        prompt:
          "Our main Q1 priority is getting a simple content workflow running before we hire.",
        reply:
          "Sensible order — I’ve noted content workflow ahead of hiring for Tim. Where do routine briefs or adaptations stall most right now?",
        updatedBadge: "Focus noted: Content workflow",
        focusLabel: "Content workflow before hiring",
      },
      {
        intent: "Ask a question",
        prompt: "How do you usually work with a team like ours?",
        reply:
          "We help turn the brand plan into a practical team shape and one simple day-to-day flow — without adding headcount or taking over your marketing. If helpful, Tim can suggest a short 30-minute call in January.",
      },
    ],
    proofHeading: "How this looked in another regulated business",
    proofBody: HOME_SECURITY_PROOF,
    sixWeekSteps: DEFAULT_SIX_WEEK_STEPS,
    secondaryCloseCard: {
      eyebrow: "London CMO Breakfast",
      body: "We still have a couple of seats left for our London CMO Breakfast at The Ivy Club on Thursday 4 February if you happen to be in town.",
    },
    founderNotes: {
      sendTimingBadge: "Hold · Mid–late Jan",
      sendTimingTone: "hold",
      cadenceSummary:
        "4 consecutive unanswered emails from Tim since Rich's last reply on 9 Sep (6 Oct, 17 Nov, 3 Dec, 22 Dec). Sending another link right after Christmas risks feeling pushy.",
      breakfastStatus:
        "Invited to 4 Feb 2027 London breakfast (22 Dec); missed 19 Nov",
      topAngle:
        "Turning the post-Sojitz growth plan into a practical team shape, content workflow, and agency vs. in-house split.",
      redactions: [
        "Madrid agency (Lola) asset-resizing remarks and 'squirrel behaviour' comment.",
        "Unannounced plan for separate-office dedicated headcount, ~60-person Eat Big Fish detail, and Lisa Cowell's name.",
        "Verbatim quote ('Accenture-style strategy at Exeter consultancy rates') and Sealaska ~$6k USD dividend detail.",
        "Internal CC labels ('dream ticket', 'go submarine', 'Stuck Operator', Marketing Academy trip note).",
      ],
      reminders: [
        "Removed unintroduced 'Waypoint session' from assistant reply guidance.",
        "FY25 SFIH turnover (£273m) vs July call figure (~£300m) deliberately omitted from prospect copy.",
        "Optional proof swap if you have a real food/FMCG story.",
      ],
    },
  },
] as const;

export function getWarmBriefBySlug(slug: string): WarmBriefData | undefined {
  return WARM_BRIEFS.find((brief) => brief.slug === slug);
}
