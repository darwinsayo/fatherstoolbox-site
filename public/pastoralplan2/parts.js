// Shared by the worksheet and the dashboard: the worksheet's parts and questions.
const PARTS = [
  {
    id: "p1", num: "Part 1", title: "In your own words",
    intro: "Start here. These are the questions behind the plan. Short answers are fine.",
    blocks: [
      { k: "q_love", label: "What do you love most about St. Cecilia?", hint: "The things we should protect and build on." },
      { k: "q_working", label: "What is already working well?", hint: "Ministries, traditions, or habits that bear fruit." },
      { k: "q_worry", label: "What worries you most about the parish?" },
      { k: "q_asked", label: "What do parishioners keep asking you for?" },
      { k: "q_strong", label: "Which ministries are strongest, and which need help?" },
      { k: "q_vision", label: "In five years, what would you like St. Cecilia to look like?", hint: "Describe a Sunday, a weekday, or a family in the parish." },
      { k: "q_voices", label: "Whom should we make sure to hear from?", hint: "Leaders, volunteers, young families, teens, older parishioners, newcomers." },
      { k: "q_limits", label: "What limits do we need to plan around?", hint: "Budget, staffing, buildings, schedules, diocesan requirements." }
    ]
  },
  {
    id: "p2", num: "Part 2", title: "The parish today",
    intro: "A snapshot of where St. Cecilia stands now. Rough numbers are fine. Leave blanks for someone else to fill in.",
    blocks: [
      { kind: "grid", fields: [
        { k: "s_mission", label: "Mission: why does St. Cecilia exist?", ph: "One sentence.", full: true, area: true },
        { k: "s_vision", label: "Vision: what do we hope to become?", ph: "One or two sentences.", full: true, area: true },
        { k: "s_households", label: "Registered households" },
        { k: "s_mass", label: "Weekend Mass attendance", ph: "By Mass time, if known" },
        { k: "s_sacraments", label: "Sacraments each year", ph: "Baptisms, First Communions, confirmations, weddings, funerals" },
        { k: "s_re", label: "Religious education or school enrollment" },
        { k: "s_ministries", label: "Ministries and approximate volunteers" },
        { k: "s_staff", label: "Paid staff and roles" },
        { k: "s_finance", label: "Finances", ph: "Offertory trend, major needs" },
        { k: "s_facilities", label: "Facilities", ph: "Condition and upcoming repairs" },
        { k: "s_survey", label: "Diocesan survey results (Disciple Maker Index)", ph: "Key findings, if the parish has them", full: true, area: true },
        { k: "s_heard", label: "What we have heard from parishioners", ph: "Three to five points from listening sessions or surveys", full: true, area: true }
      ]}
    ]
  },
  {
    id: "p3", num: "Part 3", title: "Goals and action steps",
    intro: "Work on the areas you chose above. For each, write a short goal, then up to three objectives with who leads them and by when.",
    blocks: [
      { kind: "goal", n: 1, name: "Worship", hint: "Strengthen the parish's prayer and the beauty of the liturgy.", ph: ["Add confession times", "Grow the music program", "Begin monthly adoration"] },
      { kind: "goal", n: 2, name: "Formation", hint: "Help every age group grow in knowledge and love of the faith.", ph: ["Adult faith formation", "Support parents as first teachers", "Review sacrament preparation"] },
      { kind: "goal", n: 3, name: "Evangelization and welcome", hint: "Make St. Cecilia a home for newcomers and returning Catholics.", ph: ["Train greeters for each Mass", "Follow up with every new household", "Update website and bulletin"] },
      { kind: "goal", n: 4, name: "Service and outreach", hint: "Serve the poor and those in need.", ph: ["Partner with a local charity", "Visit the homebound", "Organize a parish service day"] },
      { kind: "goal", n: 5, name: "Stewardship and facilities", hint: "Care for the parish's time, talent, treasure and buildings.", ph: ["Hold an annual ministry fair", "Publish a yearly report", "Write a five-year maintenance plan"] },
      { kind: "goal", n: 6, name: "Youth and young adults", hint: "Bring young people into the life of the parish.", ph: ["Start a middle and high school youth group", "Offer a young adult night", "Train adult mentors"] },
      { kind: "goal", n: 7, name: "School and religious education", hint: "Strengthen the parish school or religious education program.", ph: ["Recruit and train catechists", "Involve parents in formation", "Review the curriculum"] }
    ]
  },
  {
    id: "p4", num: "Part 4", title: "Measures and review",
    intro: "How we will know the plan is working, and when we will look at it again.",
    blocks: [
      { k: "m_measures", label: "How will we measure progress?", hint: "Attendance, confession times offered, new volunteers, households contacted, next survey results.", rows: 5 },
      { k: "m_review", label: "When will the pastor and pastoral council review the plan?", hint: "For example, every six months, with a report to the parish each year.", rows: 3 },
      { k: "m_prayer", label: "A closing prayer for the plan", hint: "Perhaps to St. Cecilia, patroness of music.", rows: 3 },
      { k: "m_notes", label: "Anything else you want to tell us?", rows: 4 }
    ]
  }
];
