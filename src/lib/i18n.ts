import type { Language } from '../types';

export interface Translations {
  brand: string;
  tagline: string;
  navExams: string;
  navCalendar: string;
  navNotices: string;
  navTools: string;
  darkMode: string;
  lightMode: string;
  nextExamTitle: string;
  addToCalendar: string;
  inCalendar: string;
  courtNoticeTitle: string;
  courtNoticeAction: string;
  searchPlaceholder: string;
  clearSearch: string;
  upcoming: string;
  all: string;
  finished: string;
  allTypes: string;
  publicType: string;
  privateType: string;
  allCategories: string;
  gridView: string;
  listView: string;
  upcomingExamsStat: string;
  universitiesStat: string;
  withExamDateStat: string;
  examDate: string;
  examTime: string;
  location: string;
  application: string;
  deadline: string;
  dateChanged: string;
  officialSite: string;
  markUniversity: string;
  marked: string;
  share: string;
  requirements: string;
  checkRequirements: string;
  selectGroup: string;
  officialFinalNote: string;
  noMatchingUniversities: string;
  noExamsInSection: string;
  seeMore: string;
  showLess: string;
  helperTitle: string;
  helperBody: string;
  dismiss: string;
  installTitle: string;
  installBody: string;
  installAction: string;
  installIOS: string;
  notifTitle: string;
  notifBody: string;
  enableNotif: string;
  notifEnabled: string;
  notifBlocked: string;
  calendarHeading: string;
  calendarSub: string;
  markedHeading: string;
  markedEmpty: string;
  browseExams: string;
  unmark: string;
  noticesHeading: string;
  noticesSub: string;
  noticesSearchPlaceholder: string;
  importantOnly: string;
  noNoticesFound: string;
  openSource: string;
  toolsHeading: string;
  toolsSub: string;
  tabBoardResult: string;
  tabRanking: string;
  tabRequirements: string;
  reviewsHeading: string;
  reviewsSub: string;
  yourNamePlaceholder: string;
  writeReviewPlaceholder: string;
  submitReview: string;
  recentReviews: string;
  noReviewsYet: string;
  footerAbout: string;
  footerPrivacy: string;
  footerDisclaimer: string;
  footerContact: string;
  footerVerifyNote: string;
  copyright: string;
  copyLink: string;
  linkCopied: string;
  copiedShort: string;
  close: string;
  applicationFee: string;
  openCircularPdf: string;
  circularDetails: string;
  marksDistribution: string;
  syllabus: string;
  subjectEligibility: string;
  applicationInstructions: string;
  requiredDocuments: string;
  specialConditions: string;
  monitoringHeading: string;
  monitoringSub: string;
  totalMonitored: string;
  scannedOk: string;
  failedScans: string;
  newCirculars: string;
  autoPublished: string;
  updatedCirculars: string;
  lastScanTime: string;
  recentErrorsHeading: string;
  admitCardDate: string;
  examShift: string;
  tentativeLabel: string;
  confirmedLabel: string;
  postponedLabel: string;
  rescheduledLabel: string;
  cancelledLabel: string;
  preliminaryLabel: string;
  seeMoreHub: string;
  backToExams: string;
  notAnnounced: string;
  notVerified: string;
  applicationStatusLabel: string;
  examScheduleLabel: string;
  shareHub: string;
  hubCopied: string;
  aboutInstitution: string;
  qsRankingHeading: string;
  establishedLabel: string;
  lastVerifiedLabel: string;
  officialPortalsHeading: string;
  circularsHeading: string;
  unitsAndProgramsHeading: string;
  institutionNoticesHeading: string;
}

const EN: Translations = {
  brand: 'Admission Tracker',
  tagline: 'Bangladesh university admission dates, schedules, requirements & notices in one place.',
  navExams: 'Exams',
  navCalendar: 'My Calendar',
  navNotices: 'Notices',
  navTools: 'Tools',
  darkMode: 'Dark',
  lightMode: 'Light',
  nextExamTitle: 'Next Upcoming Exam',
  addToCalendar: 'Add to my calendar',
  inCalendar: 'Saved in my calendar',
  courtNoticeTitle: 'Court Status Notice',
  courtNoticeAction: 'Read official report',
  searchPlaceholder: 'Search university, unit, or date (DU, BUET, 16 Jan)…',
  clearSearch: 'Clear search',
  upcoming: 'Upcoming',
  all: 'All',
  finished: 'Finished',
  allTypes: 'All Types',
  publicType: 'Public',
  privateType: 'Private',
  allCategories: 'All Tracks',
  gridView: 'Grid view',
  listView: 'List view',
  upcomingExamsStat: 'Upcoming exams',
  universitiesStat: 'Universities',
  withExamDateStat: 'With exam date',
  examDate: 'Exam Date',
  examTime: 'Exam Time',
  location: 'Location',
  application: 'Application',
  deadline: 'Application Deadline',
  dateChanged: 'Date Changed',
  officialSite: 'Official Website',
  markUniversity: 'Mark University',
  marked: 'Marked',
  share: 'Share',
  requirements: 'Requirements',
  checkRequirements: 'Check Requirements',
  selectGroup: 'Select applicant group',
  officialFinalNote: 'Always confirm final eligibility rules on the university’s official admission portal.',
  noMatchingUniversities: 'No matching universities found.',
  noExamsInSection: 'No exams in this section.',
  seeMore: 'Show all universities',
  showLess: 'Show fewer',
  helperTitle: 'Quick Guide & Update',
  helperBody:
    'Search any university or date, tap a card to view requirements and share links, and bookmark targets to track live countdowns on My Calendar.',
  dismiss: 'Got it',
  installTitle: 'Install Admission Tracker',
  installBody: 'Add to your home screen for quick offline access and instant exam reminders.',
  installAction: 'Install App',
  installIOS: 'Tap Share → Add to Home Screen in Safari to install.',
  notifTitle: 'Exam & Notice Alerts',
  notifBody: 'Receive reminders 7 days, 2 days, 24 hours, and 1 hour before marked exams.',
  enableNotif: 'Enable Notifications',
  notifEnabled: 'Notifications Enabled',
  notifBlocked: 'Notifications Blocked',
  calendarHeading: 'My Admission Calendar',
  calendarSub: 'Highlighted dates show exams for your bookmarked universities.',
  markedHeading: 'My Bookmarked Universities',
  markedEmpty: 'You have not marked any universities yet. Mark universities from the Exams tab to track live countdowns here.',
  browseExams: 'Browse Exams',
  unmark: 'Remove',
  noticesHeading: 'Admission Notice Board',
  noticesSub: 'Latest verified admission circulars and announcements across Bangladesh universities.',
  noticesSearchPlaceholder: 'Search notices by university or keyword…',
  importantOnly: 'Important only',
  noNoticesFound: 'No matching notices found.',
  openSource: 'Open Official Source',
  toolsHeading: 'Student Tools',
  toolsSub: 'Check official Education Board results, estimate PCM rank, and verify group eligibility.',
  tabBoardResult: 'Board Result',
  tabRanking: 'PCM Rank Estimator',
  tabRequirements: 'Requirements & Medical',
  reviewsHeading: 'Rate Your Experience',
  reviewsSub: 'How helpful was Admission Tracker for your preparation?',
  yourNamePlaceholder: 'Your name (optional)',
  writeReviewPlaceholder: 'Share your feedback or suggestion…',
  submitReview: 'Submit Review',
  recentReviews: 'Recent Reviews',
  noReviewsYet: 'No reviews yet. Be the first to share your experience.',
  footerAbout: 'About',
  footerPrivacy: 'Privacy Policy',
  footerDisclaimer: 'Disclaimer',
  footerContact: 'Contact',
  footerVerifyNote: 'Always verify critical dates and fee deadlines on each university’s official website.',
  copyright: '© 2026 Admission Tracker. Built by Abed Newaz.',
  copyLink: 'Copy share link',
  linkCopied: 'Share link copied',
  copiedShort: 'Copied',
  close: 'Close',
  applicationFee: 'Application Fee',
  openCircularPdf: 'Official Circular PDF',
  circularDetails: 'Extracted Circular Details',
  marksDistribution: 'Marks Distribution',
  syllabus: 'Syllabus',
  subjectEligibility: 'Subject Eligibility',
  applicationInstructions: 'Application Instructions',
  requiredDocuments: 'Required Documents',
  specialConditions: 'Special Conditions',
  monitoringHeading: 'Daily Circular Monitoring Status',
  monitoringSub: 'Automated once-daily Asia/Dhaka scan across verified admission-test universities.',
  totalMonitored: 'Monitored Universities',
  scannedOk: 'Successfully Scanned',
  failedScans: 'Failed Scans',
  newCirculars: 'New Circulars Detected',
  autoPublished: 'Auto-Published Boxes',
  updatedCirculars: 'Updated Circulars',
  lastScanTime: 'Last Successful Scan',
  recentErrorsHeading: 'Recent Processing Errors',
  admitCardDate: 'Admit Card',
  examShift: 'Exam Shift',
  tentativeLabel: 'Tentative',
  confirmedLabel: 'Confirmed',
  postponedLabel: 'Postponed',
  rescheduledLabel: 'Rescheduled',
  cancelledLabel: 'Cancelled',
  preliminaryLabel: 'Preliminary',
  seeMoreHub: 'See more →',
  backToExams: 'Back to all exams',
  notAnnounced: 'Not announced',
  notVerified: 'Not verified',
  applicationStatusLabel: 'Application Status',
  examScheduleLabel: 'Exam Schedule',
  shareHub: 'Share hub',
  hubCopied: 'Hub link copied',
  aboutInstitution: 'About the Institution',
  qsRankingHeading: 'QS World University Ranking',
  establishedLabel: 'Established',
  lastVerifiedLabel: 'Last verified',
  officialPortalsHeading: 'Official Portals & Notice Boards',
  circularsHeading: 'Admission Circulars & Sources',
  unitsAndProgramsHeading: 'Units & Programs',
  institutionNoticesHeading: 'Related Admission Notices',
};

const BN: Translations = {
  brand: 'Admission Tracker',
  tagline: 'বাংলাদেশের বিশ্ববিদ্যালয়গুলোর ভর্তি তারিখ, সময়সূচি, যোগ্যতা ও নোটিশ এক জায়গায়।',
  navExams: 'পরীক্ষা',
  navCalendar: 'ক্যালেন্ডার',
  navNotices: 'নোটিশ',
  navTools: 'টুলস',
  darkMode: 'ডার্ক',
  lightMode: 'লাইট',
  nextExamTitle: 'নিকটতম আসন্ন পরীক্ষা',
  addToCalendar: 'ক্যালেন্ডারে যুক্ত করুন',
  inCalendar: 'ক্যালেন্ডারে সংরক্ষিত',
  courtNoticeTitle: 'আদালতের স্থগিতাদেশ তথ্য',
  courtNoticeAction: 'অফিশিয়াল প্রতিবেদন দেখুন',
  searchPlaceholder: 'বিশ্ববিদ্যালয়, ইউনিট বা তারিখ খুঁজুন (DU, BUET, 16 Jan)…',
  clearSearch: 'অনুসন্ধান মুছুন',
  upcoming: 'আসন্ন',
  all: 'সব',
  finished: 'সমাপ্ত',
  allTypes: 'সব ধরন',
  publicType: 'পাবলিক',
  privateType: 'প্রাইভেট',
  allCategories: 'সব বিভাগ',
  gridView: 'গ্রিড ভিউ',
  listView: 'লিস্ট ভিউ',
  upcomingExamsStat: 'আসন্ন পরীক্ষা',
  universitiesStat: 'বিশ্ববিদ্যালয়',
  withExamDateStat: 'তারিখ প্রকাশিত',
  examDate: 'পরীক্ষার তারিখ',
  examTime: 'পরীক্ষার সময়',
  location: 'স্থান',
  application: 'আবেদন',
  deadline: 'আবেদনের শেষ সময়',
  dateChanged: 'তারিখ পরিবর্তিত',
  officialSite: 'অফিশিয়াল ওয়েবসাইট',
  markUniversity: 'তালিকায় রাখুন',
  marked: 'সংরক্ষিত',
  share: 'শেয়ার',
  requirements: 'যোগ্যতা',
  checkRequirements: 'যোগ্যতা যাচাই করুন',
  selectGroup: 'আপনার বিভাগ নির্বাচন করুন',
  officialFinalNote: 'চূড়ান্ত যোগ্যতা ও শর্তাবলি সংশ্লিষ্ট বিশ্ববিদ্যালয়ের অফিশিয়াল ওয়েবসাইটে যাচাই করুন।',
  noMatchingUniversities: 'কোনো বিশ্ববিদ্যালয় পাওয়া যায়নি।',
  noExamsInSection: 'এই বিভাগে কোনো পরীক্ষা নেই।',
  seeMore: 'সব বিশ্ববিদ্যালয় দেখুন',
  showLess: 'সংক্ষিপ্ত করুন',
  helperTitle: 'দ্রুত নির্দেশিকা ও আপডেট',
  helperBody:
    'বিশ্ববিদ্যালয় বা তারিখ লিখে খুঁজুন, বিস্তারিত ও যোগ্যতা দেখতে কার্ডে ট্যাপ করুন এবং ক্যালেন্ডারে লাইভ কাউন্টডাউন পেতে বুকমার্ক করুন।',
  dismiss: 'বুঝেছি',
  installTitle: 'Admission Tracker ইনস্টল করুন',
  installBody: 'অফলাইনে দ্রুত ব্যবহার এবং পরীক্ষার রিমাইন্ডার পেতে হোম স্ক্রিনে যুক্ত করুন।',
  installAction: 'অ্যাপ ইনস্টল',
  installIOS: 'ইনস্টল করতে Safari-তে Share → Add to Home Screen চাপুন।',
  notifTitle: 'নোটিশ ও পরীক্ষার অ্যালার্ট',
  notifBody: 'সংরক্ষিত পরীক্ষার ৭ দিন, ২ দিন, ২৪ ঘণ্টা এবং ১ ঘণ্টা আগে রিমাইন্ডার পান।',
  enableNotif: 'নোটিফিকেশন চালু করুন',
  notifEnabled: 'নোটিফিকেশন চালু আছে',
  notifBlocked: 'নোটিফিকেশন ব্লক করা',
  calendarHeading: 'আমার ভর্তি ক্যালেন্ডার',
  calendarSub: 'চিহ্নিত তারিখগুলোতে আপনার পছন্দের বিশ্ববিদ্যালয়ের পরীক্ষা দেখাচ্ছে।',
  markedHeading: 'আমার সংরক্ষিত বিশ্ববিদ্যালয়',
  markedEmpty: 'এখনো কোনো বিশ্ববিদ্যালয় সংরক্ষণ করা হয়নি। লাইভ কাউন্টডাউন দেখতে পরীক্ষা ট্যাব থেকে বুকমার্ক করুন।',
  browseExams: 'পরীক্ষা দেখুন',
  unmark: 'সরান',
  noticesHeading: 'ভর্তি নোটিশ বোর্ড',
  noticesSub: 'বাংলাদেশের বিশ্ববিদ্যালয়গুলোর সাম্প্রতিক ভর্তি বিজ্ঞপ্তি ও ঘোষণা।',
  noticesSearchPlaceholder: 'বিশ্ববিদ্যালয় বা বিষয় লিখে নোটিশ খুঁজুন…',
  importantOnly: 'শুধু গুরুত্বপূর্ণ',
  noNoticesFound: 'কোনো নোটিশ পাওয়া যায়নি।',
  openSource: 'অফিশিয়াল সূত্র খুলুন',
  toolsHeading: 'শিক্ষার্থী টুলস',
  toolsSub: 'বোর্ড রেজাল্ট দেখুন, PCM র‍্যাংক অনুমান করুন এবং বিভাগভিত্তিক যোগ্যতা যাচাই করুন।',
  tabBoardResult: 'বোর্ড রেজাল্ট',
  tabRanking: 'PCM র‍্যাংক অনুমান',
  tabRequirements: 'যোগ্যতা ও মেডিকেল',
  reviewsHeading: 'আপনার অভিজ্ঞতা মূল্যায়ন করুন',
  reviewsSub: 'Admission Tracker আপনার প্রস্তুতিতে কতটা সহায়ক ছিল?',
  yourNamePlaceholder: 'আপনার নাম (ঐচ্ছিক)',
  writeReviewPlaceholder: 'আপনার মতামত বা পরামর্শ লিখুন…',
  submitReview: 'রিভিউ জমা দিন',
  recentReviews: 'সাম্প্রতিক রিভিউ',
  noReviewsYet: 'এখনো কোনো রিভিউ নেই। আপনার মতামত সবার আগে শেয়ার করুন।',
  footerAbout: 'পরিচিতি',
  footerPrivacy: 'গোপনীয়তা নীতি',
  footerDisclaimer: 'দায়মুক্তি',
  footerContact: 'যোগাযোগ',
  footerVerifyNote: 'গুরুত্বপূর্ণ তারিখ ও ফি জমা দেওয়ার আগে বিশ্ববিদ্যালয়ের অফিশিয়াল ওয়েবসাইট যাচাই করুন।',
  copyright: '© ২০২৬ Admission Tracker। নির্মাতা: Abed Newaz।',
  copyLink: 'শেয়ার লিংক কপি করুন',
  linkCopied: 'শেয়ার লিংক কপি হয়েছে',
  copiedShort: 'কপি হয়েছে',
  close: 'বন্ধ করুন',
  applicationFee: 'আবেদন ফি',
  openCircularPdf: 'অফিশিয়াল বিজ্ঞপ্তি (PDF)',
  circularDetails: 'বিজ্ঞপ্তির বিস্তারিত তথ্য',
  marksDistribution: 'নম্বর বণ্টন',
  syllabus: 'সিলেবাস',
  subjectEligibility: 'বিষয়ভিত্তিক যোগ্যতা',
  applicationInstructions: 'আবেদন প্রক্রিয়া',
  requiredDocuments: 'প্রয়োজনীয় কাগজপত্র',
  specialConditions: 'বিশেষ শর্তাবলি',
  monitoringHeading: 'দৈনিক স্বয়ংক্রিয় বিজ্ঞপ্তি মনিটরিং অবস্থা',
  monitoringSub: 'বাংলাদেশ সময় (Asia/Dhaka) প্রতিদিন স্বয়ংক্রিয়ভাবে ভর্তি পরীক্ষার পোর্টাল যাচাই করা হয়।',
  totalMonitored: 'মোট মনিটরকৃত বিশ্ববিদ্যালয়',
  scannedOk: 'সফলভাবে স্ক্যান',
  failedScans: 'ব্যর্থ স্ক্যান',
  newCirculars: 'নতুন বিজ্ঞপ্তি শনাক্ত',
  autoPublished: 'স্বয়ংক্রিয় প্রকাশিত বক্স',
  updatedCirculars: 'হালনাগাদকৃত বিজ্ঞপ্তি',
  lastScanTime: 'সর্বশেষ সফল স্ক্যান',
  recentErrorsHeading: 'সাম্প্রতিক প্রসেসিং ত্রুটি',
  admitCardDate: 'প্রবেশপত্র',
  examShift: 'পরীক্ষার শিফট',
  tentativeLabel: 'সম্ভাব্য',
  confirmedLabel: 'নিশ্চিত',
  postponedLabel: 'স্থগিত',
  rescheduledLabel: 'পুনঃনির্ধারিত',
  cancelledLabel: 'বাতিল',
  preliminaryLabel: 'প্রাথমিক',
  seeMoreHub: 'আরও দেখুন →',
  backToExams: 'সব পরীক্ষায় ফিরুন',
  notAnnounced: 'ঘোষিত হয়নি',
  notVerified: 'যাচাইকৃত নয়',
  applicationStatusLabel: 'আবেদনের অবস্থা',
  examScheduleLabel: 'পরীক্ষার সময়সূচি',
  shareHub: 'হাব শেয়ার করুন',
  hubCopied: 'হাব লিংক কপি হয়েছে',
  aboutInstitution: 'প্রতিষ্ঠান সম্পর্কে',
  qsRankingHeading: 'QS ওয়ার্ল্ড ইউনিভার্সিটি র‍্যাংকিং',
  establishedLabel: 'প্রতিষ্ঠিত',
  lastVerifiedLabel: 'সর্বশেষ যাচাই',
  officialPortalsHeading: 'অফিশিয়াল পোর্টাল ও নোটিশ বোর্ড',
  circularsHeading: 'ভর্তি বিজ্ঞপ্তি ও সূত্রসমূহ',
  unitsAndProgramsHeading: 'ইউনিট ও প্রোগ্রামসমূহ',
  institutionNoticesHeading: 'সংশ্লিষ্ট ভর্তি নোটিশ',
};

export function getTranslations(lang: Language): Translations {
  return lang === 'bn' ? BN : EN;
}
