from __future__ import annotations

import json
import re
from datetime import datetime
from pathlib import Path
from typing import Any
from urllib.parse import urlparse
from zoneinfo import ZoneInfo

DHAKA_TZ = ZoneInfo("Asia/Dhaka")
REGISTRY_FILE = Path("university-registry.json")
STATUS_FILE = Path("monitoring-status.json")
STATE_FILE = Path("monitoring-state.json")
DATA_FILE = Path("data.js")

NON_TEST_SIGNAL_RE = re.compile(
    r"(?:no\s+admission\s+test|without\s+(?:any\s+)?admission\s+test|"
    r"based\s+(?:solely|only|purely)\s+on\s+(?:ssc|hsc|gpa)|"
    r"gpa[\s-]+based\s+merit\s+list|"
    r"ভর্তি\s+পরীক্ষা\s+ছাড়া|ভর্তি\s+পরীক্ষা\s+ব্যতীত|কোনো\s+ভর্তি\s+পরীক্ষা\s+হবে\s+না|"
    r"জিপিএ[\s-]+র\s+ভিত্তিতে\s+মেধা\s+তালিকা)",
    re.I,
)

ADMISSION_TEST_SIGNAL_RE = re.compile(
    r"(?:undergraduate\s+admission\s+(?:test|exam|examination|circular)|"
    r"admission\s+(?:test|exam|examination|written\s+test)|entry\s+test|"
    r"mcq\s+(?:and|&)?\s*written|unit[\s-]+wise\s+admission|cluster\s+admission\s+test|"
    r"স্নাতক\s*\(?সম্মান\)?\s*ভর্তি\s*পরীক্ষা|ভর্তি\s*পরীক্ষা|লিখিত\s*পরীক্ষা|প্রবেশিকা\s*পরীক্ষা)",
    re.I,
)

# Canonical curated seed covering Bangladesh test-conducting universities (including universities
# whose current cycle dates are not published yet) AND explicit non-test exclusions.
CURATED_REGISTRY_SEEDS: list[dict[str, Any]] = [
    # Major Public & Centralized Admission-Test Universities
    {
        "slug": "du",
        "name": "University of Dhaka (DU)",
        "shortName": "DU",
        "institutionType": "Public / Centralized",
        "conductsAdmissionTest": True,
        "websiteUrl": "https://www.du.ac.bd/",
        "admissionPortalUrl": "https://admission.eis.du.ac.bd/",
        "noticeBoardUrls": ["https://admission.eis.du.ac.bd/", "https://www.du.ac.bd/notices"],
        "allowedDomains": ["du.ac.bd", "admission.eis.du.ac.bd", "iba-du.edu"],
        "logoFilename": "DU.webp",
    },
    {
        "slug": "buet",
        "name": "Bangladesh University of Engineering and Technology (BUET)",
        "shortName": "BUET",
        "institutionType": "Public / Centralized",
        "conductsAdmissionTest": True,
        "websiteUrl": "https://www.buet.ac.bd/",
        "admissionPortalUrl": "https://ugadmission.buet.ac.bd/",
        "noticeBoardUrls": ["https://ugadmission.buet.ac.bd/", "https://www.buet.ac.bd/web/#/notices"],
        "allowedDomains": ["buet.ac.bd", "ugadmission.buet.ac.bd"],
        "logoFilename": "BUET.webp",
    },
    {
        "slug": "ju",
        "name": "Jahangirnagar University (JU)",
        "shortName": "JU",
        "institutionType": "Public / Centralized",
        "conductsAdmissionTest": True,
        "websiteUrl": "https://juniv.edu/",
        "admissionPortalUrl": "https://admission.juniv.edu/",
        "noticeBoardUrls": [
            "https://admission.juniv.edu/",
            "https://juadmission.org/",
            "https://juniv.edu/discussion/18716",
            "https://juniv.edu/discussion/18670",
            "https://www.iba-ju.edu.bd/admission",
        ],
        "allowedDomains": ["juniv.edu", "admission.juniv.edu", "juadmission.org", "api.juadmission.org", "iba-ju.edu.bd"],
        "logoFilename": "JU.png",
    },
    {
        "slug": "ru",
        "name": "University of Rajshahi (RU)",
        "shortName": "RU",
        "institutionType": "Public / Centralized",
        "conductsAdmissionTest": True,
        "websiteUrl": "https://www.ru.ac.bd/",
        "admissionPortalUrl": "https://admission.ru.ac.bd/",
        "noticeBoardUrls": ["https://admission.ru.ac.bd/", "https://application.ru.ac.bd/"],
        "allowedDomains": ["ru.ac.bd", "admission.ru.ac.bd", "application.ru.ac.bd"],
        "logoFilename": "RU.webp",
    },
    {
        "slug": "cu",
        "name": "University of Chittagong (CU)",
        "shortName": "CU",
        "institutionType": "Public / Centralized",
        "conductsAdmissionTest": True,
        "websiteUrl": "https://cu.ac.bd/",
        "admissionPortalUrl": "https://admission.cu.ac.bd/",
        "noticeBoardUrls": ["https://admission.cu.ac.bd/", "https://admission.cu.ac.bd/application-process", "https://admission.cu.ac.bd/fee-payment-rules", "https://cu.ac.bd/notice-board/", "https://cu.ac.bd/"],
        "allowedDomains": ["cu.ac.bd", "admission.cu.ac.bd"],
        "logoFilename": "University_of_Chittagong.webp",
    },
    {
        "slug": "jnu",
        "name": "Jagannath University (JnU)",
        "shortName": "JnU",
        "institutionType": "Public / Centralized",
        "conductsAdmissionTest": True,
        "websiteUrl": "https://jnu.ac.bd/",
        "admissionPortalUrl": "https://admission.jnu.ac.bd/",
        "noticeBoardUrls": ["https://admission.jnu.ac.bd/", "https://jnu.ac.bd/"],
        "allowedDomains": ["jnu.ac.bd", "admission.jnu.ac.bd"],
        "logoFilename": "Jagannath_University.webp",
    },
    {
        "slug": "kuet",
        "name": "Khulna University of Engineering & Technology (KUET)",
        "shortName": "KUET",
        "institutionType": "Public / Centralized",
        "conductsAdmissionTest": True,
        "websiteUrl": "https://www.kuet.ac.bd/",
        "admissionPortalUrl": "https://admission.kuet.ac.bd/",
        "noticeBoardUrls": ["https://admission.kuet.ac.bd/","https://admission.kuet.ac.bd/uploads/notices/2.Prospectus-Ban.pdf","https://kuet.ac.bd/notices/all","https://www.kuet.ac.bd/registrar","https://kuet.ac.bd/","https://www.kuet.ac.bd/"],
        "allowedDomains": ["kuet.ac.bd","admission.kuet.ac.bd","www.kuet.ac.bd"],
        "logoFilename": "KUET.webp",
    },
    {
        "slug": "ruet",
        "name": "Rajshahi University of Engineering & Technology (RUET)",
        "shortName": "RUET",
        "institutionType": "Public",
        "conductsAdmissionTest": True,
        "websiteUrl": "https://www.ruet.ac.bd/",
        "admissionPortalUrl": "https://www.admission.ruet.ac.bd/",
        "noticeBoardUrls": ["https://admission.ruet.ac.bd/notices/uploads/2026/Prospectus_English_2026-2027-ed36a9.pdf", "https://www.admission.ruet.ac.bd/", "https://admission.ruet.ac.bd/notice.html"],
        "allowedDomains": ["ruet.ac.bd", "admission.ruet.ac.bd"],
        "logoFilename": "RUET.webp",
    },
    {
        "slug": "cuet",
        "name": "Chittagong University of Engineering & Technology (CUET)",
        "shortName": "CUET",
        "institutionType": "Public / Centralized",
        "conductsAdmissionTest": True,
        "websiteUrl": "https://cuet.ac.bd/",
        "admissionPortalUrl": "https://cuet.ac.bd/admission",
        "noticeBoardUrls": ["https://cuet.ac.bd/admission", "https://cuet.ac.bd/", "https://www.cuet.ac.bd/notices"],
        "allowedDomains": ["cuet.ac.bd", "admissioncuet.ac.bd"],
        "logoFilename": "CUET.webp",
    },
    {
        "slug": "ku",
        "name": "Khulna University (KU)",
        "shortName": "KU",
        "institutionType": "Public / Centralized",
        "conductsAdmissionTest": True,
        "websiteUrl": "https://ku.ac.bd/",
        "admissionPortalUrl": "https://admission.ku.ac.bd/",
        "noticeBoardUrls": ["https://admission.ku.ac.bd/","https://ku.ac.bd/?page_id=1694","https://ku.ac.bd/"],
        "allowedDomains": ["ku.ac.bd","admission.ku.ac.bd"],
        "logoFilename": "KU.webp",
    },
    {
        "slug": "sust",
        "name": "Shahjalal University of Science & Technology (SUST)",
        "shortName": "SUST",
        "institutionType": "Public",
        "conductsAdmissionTest": True,
        "websiteUrl": "https://www.sust.edu/",
        "admissionPortalUrl": "https://admission.sust.edu.bd/",
        "noticeBoardUrls": ["https://admission.sust.edu.bd/", "https://admission.sust.edu.bd/prospectus_eng_2026.pdf", "https://www.sust.edu/admission"],
        "allowedDomains": ["sust.edu", "sust.edu.bd", "admission.sust.edu.bd"],
        "logoFilename": "SUST.png",
    },
    {
        "slug": "bup",
        "name": "Bangladesh University of Professionals (BUP)",
        "shortName": "BUP",
        "institutionType": "Public / Centralized",
        "conductsAdmissionTest": True,
        "websiteUrl": "https://bup.edu.bd/",
        "admissionPortalUrl": "https://admission.bup.edu.bd/",
        "noticeBoardUrls": ["https://admission.bup.edu.bd/Admission/NoticeAll","https://admission.bup.edu.bd/Upload/Notices/BUP%20Admission%20Advertisement%202026-2027.pdf","https://admission.bup.edu.bd/Admission/Home"],
        "allowedDomains": ["bup.edu.bd", "admission.bup.edu.bd"],
        "logoFilename": "BUP.webp",
    },
    {
        "slug": "mist",
        "name": "Military Institute of Science and Technology (MIST)",
        "shortName": "MIST",
        "institutionType": "Public / Centralized",
        "conductsAdmissionTest": True,
        "websiteUrl": "https://www.mist.ac.bd/",
        "admissionPortalUrl": "https://www.admission.mist.ac.bd/",
        "noticeBoardUrls": ["https://www.admission.mist.ac.bd/","https://special-enrollment.mist.ac.bd/","https://admission.mist.ac.bd/apply","https://special-enrollment.mist.ac.bd/apply","https://mic.mist.ac.bd/notices","https://www.mist.ac.bd/"],
        "allowedDomains": ["mist.ac.bd","admission.mist.ac.bd","admissions.mist.ac.bd","mic.mist.ac.bd","special-enrollment.mist.ac.bd"],
        "logoFilename": "MIST.webp",
    },
    {
        "slug": "iut",
        "name": "Islamic University of Technology (IUT)",
        "shortName": "IUT",
        "institutionType": "Public / OIC",
        "conductsAdmissionTest": True,
        "websiteUrl": "https://www.iutoic-dhaka.edu/",
        "admissionPortalUrl": "https://admission.iutoic-dhaka.edu/",
        "noticeBoardUrls": ["https://admission.iutoic-dhaka.edu/notice","https://admission.iutoic-dhaka.edu/admission-roadmap","https://www.iutoic-dhaka.edu/"],
        "allowedDomains": ["iutoic-dhaka.edu","admission.iutoic-dhaka.edu"],
        "logoFilename": "Islamic_University_of_Technology.webp",
    },
    {
        "slug": "butex",
        "name": "Bangladesh University of Textiles (BUTEX)",
        "shortName": "BUTEX",
        "institutionType": "Public",
        "conductsAdmissionTest": True,
        "websiteUrl": "https://www.butex.edu.bd/",
        "admissionPortalUrl": "https://www.butex.edu.bd/",
        "noticeBoardUrls": ["https://www.butex.edu.bd/admission/", "https://www.butex.edu.bd/"],
        "allowedDomains": ["butex.edu.bd"],
        "logoFilename": "BUTEX.svg",
    },
    {
        "slug": "cou",
        "name": "Comilla University (CoU)",
        "shortName": "CoU",
        "institutionType": "Public",
        "conductsAdmissionTest": True,
        "websiteUrl": "https://www.cou.ac.bd/",
        "admissionPortalUrl": "https://www.cou.ac.bd/index.php/admission",
        "noticeBoardUrls": ["https://www.cou.ac.bd/index.php/admission", "https://www.cou.ac.bd/"],
        "allowedDomains": ["cou.ac.bd"],
        "logoFilename": "Comilla_University.png",
    },
    {
        "slug": "hstu",
        "name": "Hajee Mohammad Danesh Science and Technology University (HSTU)",
        "shortName": "HSTU",
        "institutionType": "Public",
        "conductsAdmissionTest": True,
        "websiteUrl": "https://hstu.ac.bd/",
        "admissionPortalUrl": "https://hstu.ac.bd/admission",
        "admissionPortalUrl": "https://hstu.ac.bd/admission/index",
        "noticeBoardUrls": ["https://hstu.ac.bd/uploads/admission_2027/admission_circular_updated_13_12_26.pdf", "https://hstu.ac.bd/admission/index", "https://hstu.ac.bd/admission", "https://hstu.ac.bd/"],
        "allowedDomains": ["hstu.ac.bd"],
        "logoFilename": "HSTU.png",
    },
    {
        "slug": "aaub",
        "name": "Aviation and Aerospace University, Bangladesh (AAUB)",
        "shortName": "AAUB",
        "institutionType": "Public",
        "conductsAdmissionTest": True,
        "websiteUrl": "https://aaub.edu.bd/",
        "admissionPortalUrl": "https://admission.aaub.edu.bd/",
        "noticeBoardUrls": ["https://admission.aaub.edu.bd/", "https://aaub.edu.bd/"],
        "allowedDomains": ["aaub.edu.bd", "admission.aaub.edu.bd"],
        "logoFilename": "AAUB.png",
    },
    {
        "slug": "bmu",
        "name": "Bangladesh Maritime University (BMU)",
        "shortName": "BMU",
        "institutionType": "Public",
        "conductsAdmissionTest": True,
        "websiteUrl": "https://bmu.edu.bd/",
        "admissionPortalUrl": "https://applyonline.bmu.edu.bd/Admission/Home",
        "noticeBoardUrls": ["https://applyonline.bmu.edu.bd/Admission/Home", "https://applyonline.bmu.edu.bd/Admission/Candidate/SelectProgramV3", "https://applyonline.bmu.edu.bd/Upload/Admission%20Instructions/Admission_Instruction_FEOS_2027.pdf", "https://applyonline.bmu.edu.bd/Upload/Admission%20Instructions/Admission_Instruction_FET_2027.pdf", "https://applyonline.bmu.edu.bd/Upload/Admission%20Instructions/Admission_Instruction_FMGP_2027.pdf", "https://applyonline.bmu.edu.bd/Upload/Admission%20Instructions/Admission_Instruction_FSA_2027.pdf", "https://bmu.edu.bd/admission/admission-notice"],
        "allowedDomains": ["bmu.edu.bd", "bsmrmu.edu.bd", "applyonline.bmu.edu.bd"],
        "logoFilename": "BMU.png",
    },
    {
        "slug": "gst-cluster",
        "name": "GST Cluster — 20 Public Universities",
        "shortName": "GST",
        "institutionType": "Public / Centralized GST Cluster",
        "conductsAdmissionTest": True,
        "websiteUrl": "https://gstadmission.ac.bd/",
        "admissionPortalUrl": "https://gstadmission.ac.bd/",
        "noticeBoardUrls": ["https://gstadmission.ac.bd/", "https://neu.ac.bd/wp-content/uploads/2026/12/Circular-GST-2026-27.pdf", "https://admission.just.edu.bd/Home/Index"],
        "allowedDomains": ["gstadmission.ac.bd", "just.edu.bd", "neu.ac.bd"],
        "logoFilename": "GST_Guccho_Universities_Integrated_Admission_Test.webp",
    },
    {
        "slug": "dgme-medical",
        "name": "Medical Admission (DGME Central MBBS / BDS)",
        "shortName": "DGME",
        "institutionType": "Public / Centralized",
        "conductsAdmissionTest": True,
        "websiteUrl": "https://dgme.gov.bd/",
        "admissionPortalUrl": "https://dgme.teletalk.com.bd/mbbs/",
        "noticeBoardUrls": ["https://dghs.gov.bd/pages/notices/","https://dghs.gov.bd/","https://dgme.teletalk.com.bd/mbbs/","https://dgme.teletalk.com.bd/mbbs/docs/instructions.pdf","https://dgme.gov.bd/"],
        "allowedDomains": ["dgme.gov.bd","dgme.teletalk.com.bd","dghs.gov.bd","foreignstudents.dgme.gov.bd"],
        "logoFilename": "DGME.png",
    },
    # Eligible Bangladesh Test-Conducting Universities Not Yet Always Covered Individually (monitored even if dates unpublished)
    {
        "slug": "acas-agri-cluster",
        "name": "Agricultural Universities Cluster (ACAS)",
        "shortName": "ACAS",
        "institutionType": "Public / Centralized",
        "conductsAdmissionTest": True,
        "websiteUrl": "https://acas.edu.bd/",
        "admissionPortalUrl": "https://acas.edu.bd/",
        "noticeBoardUrls": ["https://acas.edu.bd/", "https://www.bau.edu.bd/"],
        "allowedDomains": ["acas.edu.bd", "bau.edu.bd", "sau.edu.bd", "bsmrau.edu.bd", "cvasu.ac.bd"],
    },
    {
        "slug": "duet",
        "name": "Dhaka University of Engineering & Technology (DUET)",
        "shortName": "DUET",
        "institutionType": "Public",
        "conductsAdmissionTest": True,
        "websiteUrl": "https://www.duet.ac.bd/",
        "admissionPortalUrl": "https://admission.duet.ac.bd/",
        "noticeBoardUrls": ["https://www.duet.ac.bd/notices", "https://admission.duet.ac.bd/"],
        "allowedDomains": ["duet.ac.bd", "admission.duet.ac.bd"],
    },
    {
        "slug": "iu",
        "name": "Islamic University, Bangladesh (IU)",
        "shortName": "IU",
        "institutionType": "Public",
        "conductsAdmissionTest": True,
        "websiteUrl": "https://www.iu.ac.bd/",
        "admissionPortalUrl": "https://iu.ac.bd/",
        "noticeBoardUrls": ["https://www.iu.ac.bd/index.php/site/notices"],
        "allowedDomains": ["iu.ac.bd"],
    },
    {
        "slug": "just",
        "name": "Jashore University of Science and Technology (JUST)",
        "shortName": "JUST",
        "institutionType": "Public",
        "conductsAdmissionTest": True,
        "websiteUrl": "https://just.edu.bd/",
        "admissionPortalUrl": "https://admission.just.edu.bd/Home/Index",
        "noticeBoardUrls": ["https://admission.just.edu.bd/Home/Index", "https://just.edu.bd/notices"],
        "allowedDomains": ["just.edu.bd", "admission.just.edu.bd"],
    },
    {
        "slug": "nstu",
        "name": "Noakhali Science and Technology University (NSTU)",
        "shortName": "NSTU",
        "institutionType": "Public",
        "conductsAdmissionTest": True,
        "websiteUrl": "https://www.nstu.edu.bd/",
        "admissionPortalUrl": "https://admission.nstu.edu.bd/",
        "noticeBoardUrls": ["https://www.nstu.edu.bd/","https://www.nstu.edu.bd/services/ViewNoticeDetails/336","https://admission.nstu.edu.bd/","https://admission.nstu.edu.bd/prospectus/aunit"],
        "allowedDomains": ["nstu.edu.bd","admission.nstu.edu.bd"],
    },
    {
        "slug": "mbstu",
        "name": "Mawlana Bhashani Science and Technology University (MBSTU)",
        "shortName": "MBSTU",
        "institutionType": "Public",
        "conductsAdmissionTest": True,
        "websiteUrl": "https://mbstu.ac.bd/",
        "admissionPortalUrl": "https://mbstu.ac.bd/",
        "noticeBoardUrls": ["https://mbstu.ac.bd/notices/"],
        "allowedDomains": ["mbstu.ac.bd"],
    },
    {
        "slug": "pust",
        "name": "Pabna University of Science and Technology (PUST)",
        "shortName": "PUST",
        "institutionType": "Public",
        "conductsAdmissionTest": True,
        "websiteUrl": "https://www.pust.ac.bd/",
        "admissionPortalUrl": "https://www.pust.ac.bd/admission",
        "noticeBoardUrls": ["https://www.pust.ac.bd/admission", "https://www.pust.ac.bd/"],
        "allowedDomains": ["pust.ac.bd"],
    },
    {
        "slug": "brur",
        "name": "Begum Rokeya University, Rangpur (BRUR)",
        "shortName": "BRUR",
        "institutionType": "Public",
        "conductsAdmissionTest": True,
        "websiteUrl": "https://brur.ac.bd/",
        "admissionPortalUrl": "https://brur.ac.bd/admission/",
        "noticeBoardUrls": ["https://www.brur.ac.bd/admission/undergraduate", "https://brur.ac.bd/notices/", "https://brur.ac.bd/admission/"],
        "allowedDomains": ["brur.ac.bd"],
    },
    {
        "slug": "afmc",
        "name": "Armed Forces Medical College (AFMC)",
        "shortName": "AFMC",
        "institutionType": "Public",
        "conductsAdmissionTest": True,
        "websiteUrl": "https://www.afmc.edu.bd/",
        "admissionPortalUrl": "https://www.afmc.edu.bd/",
        "noticeBoardUrls": ["https://www.afmc.edu.bd/","https://afmc.edu.bd/","https://afmc.teletalk.com.bd/"],
        "allowedDomains": ["afmc.edu.bd","afmc.teletalk.com.bd"],
    },
    # Private Admission-Test Universities
    {
        "slug": "nsu",
        "name": "North South University (NSU)",
        "shortName": "NSU",
        "institutionType": "Private",
        "conductsAdmissionTest": True,
        "websiteUrl": "https://www.northsouth.edu/",
        "admissionPortalUrl": "https://apply.northsouth.edu/admission_registration_office.view",
        "noticeBoardUrls": ["https://apply.northsouth.edu/admission_registration_office.view","https://northsouth.edu/news-events/nsu-hosts-admission-test-for-spring-2027-semester-in-two-shifts.html","https://apply.northsouth.edu/","https://apply.northsouth.edu/login.view","https://admissions.northsouth.edu/requirement","https://admissions.northsouth.edu/","https://admissions.northsouth.edu/images/ug/proctor_guide/proctor_guide_general_morning.pdf"],
        "allowedDomains": ["northsouth.edu","www.northsouth.edu","apply.northsouth.edu","admissions.northsouth.edu"],
        "logoFilename": "nsu.webp",
    },
    {
        "slug": "bracu",
        "name": "BRAC University",
        "shortName": "BRAC",
        "institutionType": "Private",
        "conductsAdmissionTest": True,
        "websiteUrl": "https://www.bracu.ac.bd/",
        "admissionPortalUrl": "https://www.bracu.ac.bd/ug-domestic-applicant",
        "noticeBoardUrls": ["https://www.bracu.ac.bd/sites/default/files/uploads/2026/12/01/Notice%20for%20Selected%20results%20Main%20list%20Spring%202027_0.pdf","https://www.bracu.ac.bd/admission-test-results-notice-spring-2027","https://bracu.ac.bd/","https://www.bracu.ac.bd/ug-domestic-applicant"],
        "allowedDomains": ["bracu.ac.bd","www.bracu.ac.bd","applicant.bracu.ac.bd"],
        "logoFilename": "BRAC.webp",
    },
    {
        "slug": "aiub",
        "name": "American International University-Bangladesh (AIUB)",
        "shortName": "AIUB",
        "institutionType": "Private",
        "conductsAdmissionTest": True,
        "websiteUrl": "https://www.aiub.edu/",
        "admissionPortalUrl": "https://study.aiub.edu/admission",
        "noticeBoardUrls": ["https://study.aiub.edu/admission", "https://www.aiub.edu/admission"],
        "allowedDomains": ["aiub.edu", "study.aiub.edu"],
        "logoFilename": "AIUB.webp",
    },
    {
        "slug": "ewu",
        "name": "East West University (EWU)",
        "shortName": "EWU",
        "institutionType": "Private",
        "conductsAdmissionTest": True,
        "websiteUrl": "https://www.ewubd.edu/",
        "admissionPortalUrl": "https://www.ewubd.edu/undergraduate-dates-deadline",
        "noticeBoardUrls": ["https://www.ewubd.edu/undergraduate-dates-deadline", "https://admission.ewubd.edu/"],
        "allowedDomains": ["ewubd.edu", "admission.ewubd.edu"],
        "logoFilename": "EWU.webp",
    },
    {
        "slug": "iub",
        "name": "Independent University, Bangladesh (IUB)",
        "shortName": "IUB",
        "institutionType": "Private",
        "conductsAdmissionTest": True,
        "websiteUrl": "https://iub.ac.bd/",
        "admissionPortalUrl": "https://iub.ac.bd/admissions/undergraduate-admissions",
        "noticeBoardUrls": ["https://iub.ac.bd/","https://iub.ac.bd/admissions/undergraduate-admissions"],
        "allowedDomains": ["iub.ac.bd","admission.iub.ac.bd"],
        "logoFilename": "Independent_University_Bangladesh.webp",
    },
    {
        "slug": "uiu",
        "name": "United International University (UIU)",
        "shortName": "UIU",
        "institutionType": "Private",
        "conductsAdmissionTest": True,
        "websiteUrl": "https://www.uiu.ac.bd/",
        "admissionPortalUrl": "https://admission.uiu.ac.bd/admission/Home.aspx",
        "noticeBoardUrls": ["https://admission.uiu.ac.bd/admission/Home.aspx", "https://www.uiu.ac.bd/admission/"],
        "allowedDomains": ["uiu.ac.bd", "admission.uiu.ac.bd"],
        "logoFilename": "UIU.webp",
    },
    {
        "slug": "aust",
        "name": "Ahsanullah University of Science and Technology (AUST)",
        "shortName": "AUST",
        "institutionType": "Private",
        "conductsAdmissionTest": True,
        "websiteUrl": "https://www.aust.edu/",
        "admissionPortalUrl": "https://admission.aust.edu/",
        "noticeBoardUrls": ["https://admission.aust.edu/", "https://www.aust.edu/admission"],
        "allowedDomains": ["aust.edu", "admission.aust.edu"],
        "logoFilename": "Ahsanullah_University_of_Science_and_Technology.webp",
    },
    {
        "slug": "ulab",
        "name": "University of Liberal Arts Bangladesh (ULAB)",
        "shortName": "ULAB",
        "institutionType": "Private",
        "conductsAdmissionTest": True,
        "websiteUrl": "https://ulab.edu.bd/",
        "admissionPortalUrl": "https://admissions.ulab.edu.bd/",
        "noticeBoardUrls": ["https://admissions.ulab.edu.bd/", "https://ulab.edu.bd/admission"],
        "allowedDomains": ["ulab.edu.bd", "admissions.ulab.edu.bd"],
        "logoFilename": "University_of_Liberal_Arts_Bangladesh.webp",
    },
    {
        "slug": "gub",
        "name": "Green University of Bangladesh (GUB)",
        "shortName": "GUB",
        "institutionType": "Private",
        "conductsAdmissionTest": True,
        "websiteUrl": "https://green.edu.bd/",
        "admissionPortalUrl": "https://applyonline.green.edu.bd/admission/Candidate/SelectProgramBachelor.aspx?ecat=4",
        "noticeBoardUrls": [
            "https://applyonline.green.edu.bd/admission/Candidate/SelectProgramBachelor.aspx?ecat=4",
            "https://green.edu.bd/MAIN-SITE-GUB/public/admission-req-local-students",
        ],
        "allowedDomains": ["green.edu.bd", "applyonline.green.edu.bd"],
        "logoFilename": "GUB.webp",
    },
    {
        "slug": "iiuc",
        "name": "International Islamic University Chittagong (IIUC)",
        "shortName": "IIUC",
        "institutionType": "Private",
        "conductsAdmissionTest": True,
        "websiteUrl": "https://www.iiuc.ac.bd/",
        "admissionPortalUrl": "https://web.iiuc.ac.bd/",
        "noticeBoardUrls": ["https://web.iiuc.ac.bd/", "https://www.iiuc.ac.bd/admission"],
        "allowedDomains": ["iiuc.ac.bd", "web.iiuc.ac.bd"],
        "logoFilename": "IIUC.webp",
    },
    {
        "slug": "uap",
        "name": "University of Asia Pacific (UAP)",
        "shortName": "UAP",
        "institutionType": "Private",
        "conductsAdmissionTest": True,
        "websiteUrl": "https://www.uap-bd.edu/",
        "admissionPortalUrl": "https://admission.uap-bd.edu/",
        "noticeBoardUrls": ["https://admission.uap-bd.edu/", "https://www.uap-bd.edu/admission.php"],
        "allowedDomains": ["uap-bd.edu", "admission.uap-bd.edu"],
    },
    {
        "slug": "seu",
        "name": "Southeast University (SEU)",
        "shortName": "SEU",
        "institutionType": "Private",
        "conductsAdmissionTest": True,
        "websiteUrl": "https://seu.edu.bd/",
        "admissionPortalUrl": "https://admission.seu.edu.bd/",
        "noticeBoardUrls": ["https://seu.edu.bd/admissions","https://english.seu.edu.bd/admissions","https://english.seu.edu.bd/admission-faqs","https://seu.edu.bd/public/admission-faqs","https://seu.edu.bd/admission-requirements-undergraduate","https://admission.seu.edu.bd/","https://seu.edu.bd/admission-and-promotion-office","https://seu.edu.bd/"],
        "allowedDomains": ["seu.edu.bd","www.seu.edu.bd","admission.seu.edu.bd","english.seu.edu.bd","bangla.seu.edu.bd"],
    },
    {
        "slug": "diu",
        "name": "Daffodil International University (DIU)",
        "shortName": "DIU",
        "institutionType": "Private",
        "conductsAdmissionTest": True,
        "websiteUrl": "https://daffodilvarsity.edu.bd/",
        "admissionPortalUrl": "https://admission.daffodilvarsity.edu.bd/",
        "noticeBoardUrls": ["https://admission.daffodilvarsity.edu.bd/", "https://daffodilvarsity.edu.bd/admission"],
        "allowedDomains": ["daffodilvarsity.edu.bd", "admission.daffodilvarsity.edu.bd"],
    },
    # Explicitly excluded non-admission-test universities (documented so discovery never erroneously adds them)
    {
        "slug": "nu-excluded",
        "name": "National University, Bangladesh (NU)",
        "shortName": "NU",
        "institutionType": "Public",
        "conductsAdmissionTest": False,
        "exclusionReason": "Does not conduct an undergraduate admission test (GPA-based centralized placement).",
        "websiteUrl": "https://www.nu.ac.bd/",
        "admissionPortalUrl": "https://app1.nu.edu.bd/",
        "noticeBoardUrls": [],
        "allowedDomains": ["nu.ac.bd", "nu.edu.bd"],
        "monitoringEnabled": False,
    },
    {
        "slug": "bou-excluded",
        "name": "Bangladesh Open University (BOU)",
        "shortName": "BOU",
        "institutionType": "Public",
        "conductsAdmissionTest": False,
        "exclusionReason": "Open distance-learning institution without standard unified undergraduate entry test.",
        "websiteUrl": "https://www.bou.ac.bd/",
        "admissionPortalUrl": "https://osapsnew.bou.ac.bd/",
        "noticeBoardUrls": [],
        "allowedDomains": ["bou.ac.bd"],
        "monitoringEnabled": False,
    },
]


def slugify_university(value: str) -> str:
    cleaned = re.sub(r"\([^)]*\)", "", str(value or "")).strip().lower()
    cleaned = re.sub(r"[^a-z0-9]+", "-", cleaned).strip("-")
    return cleaned or "university"


def infer_allowed_domains(urls: list[str]) -> list[str]:
    domains: list[str] = []
    for raw in urls:
        if not raw:
            continue
        try:
            host = urlparse(str(raw)).netloc.lower()
        except Exception:
            continue
        if not host:
            continue
        host_clean = host[4:] if host.startswith("www.") else host
        if host_clean not in domains:
            domains.append(host_clean)
    return domains


def classify_admission_test_eligibility(name: str, text: str = "") -> tuple[bool, str | None]:
    """Return (conducts_admission_test, exclusion_reason) based on institution profile and text."""
    lowered_name = str(name or "").lower()
    if any(token in lowered_name for token in ("national university", "open university", "islamic arabic university")):
        return False, "Institution conducts GPA/affiliate intake without a university admission test."

    cleaned_text = re.sub(r"\s+", " ", str(text or "")).strip()
    if cleaned_text:
        has_non_test = bool(NON_TEST_SIGNAL_RE.search(cleaned_text))
        stripped_negations = NON_TEST_SIGNAL_RE.sub(" ", cleaned_text)
        has_test = bool(ADMISSION_TEST_SIGNAL_RE.search(stripped_negations))
        if has_non_test and not has_test:
            return False, "Official page explicitly states admission is GPA-based without an admission test."
        if has_test:
            return True, None
    return True, None


def _match_seed_slug(exam: dict[str, Any], seed_by_domain: dict[str, str], seed_by_short: dict[str, str]) -> str | None:
    short = str(exam.get("universityShortName") or "").strip().lower()
    name = str(exam.get("universityName") or "").strip().lower()
    if short == "iba-ju" or "iba-ju" in name:
        return "ju"
    if short == "ru iba":
        return "ru"
    if short in seed_by_short:
        return seed_by_short[short]
    for url_field in ("officialUrl", "requirementsSource"):
        raw = str(exam.get(url_field) or "")
        if raw:
            host = urlparse(raw).netloc.lower()
            host_clean = host[4:] if host.startswith("www.") else host
            for domain, slug in seed_by_domain.items():
                if host_clean == domain or host_clean.endswith("." + domain):
                    return slug
    return None


def _load_data_exams(data_path: Path = DATA_FILE) -> list[dict[str, Any]]:
    if not data_path.exists():
        return []
    text = data_path.read_text(encoding="utf-8")
    m = re.search(r"window\.ADMISSION_EXAMS\s*=\s*(\[.*\]);?\s*$", text, re.S)
    if not m:
        return []
    parsed = json.loads(m.group(1))
    return parsed if isinstance(parsed, list) else []


def ensure_registry(
    registry_path: Path = REGISTRY_FILE,
    data_path: Path = DATA_FILE,
    merge_curated: bool = True,
) -> dict[str, Any]:
    """Load or build the structured monitoring registry, syncing all existing data.js entries + curated seeds."""
    existing_records: dict[str, dict[str, Any]] = {}
    existing_meta: dict[str, Any] = {}
    if registry_path.exists():
        try:
            loaded = json.loads(registry_path.read_text(encoding="utf-8"))
            existing_meta = {k: v for k, v in loaded.items() if k != "universities"}
            for item in loaded.get("universities") or []:
                if isinstance(item, dict) and item.get("slug"):
                    existing_records[item["slug"]] = item
        except Exception:
            existing_records = {}

    merged: dict[str, dict[str, Any]] = dict(existing_records)
    seed_by_domain: dict[str, str] = {}
    seed_by_short: dict[str, str] = {}

    if merge_curated or not existing_records:
        for seed in CURATED_REGISTRY_SEEDS:
            slug = seed["slug"]
            for d in seed.get("allowedDomains") or []:
                seed_by_domain[d.lower()] = slug
            seed_by_short[seed["shortName"].lower()] = slug

            prev = merged.get(slug, {})
            prev_notices = [u for u in (prev.get("noticeBoardUrls") or []) if "ju-admission.org" not in str(u)]
            prev_domains = [d for d in (prev.get("allowedDomains") or []) if str(d).lower() != "ju-admission.org"]
            prev_portal = prev.get("admissionPortalUrl")
            if prev_portal and "ju-admission.org" in str(prev_portal):
                prev_portal = None
            notice_urls = list(dict.fromkeys([*(seed.get("noticeBoardUrls") or []), *prev_notices]))
            allowed_domains = list(dict.fromkeys([*(seed.get("allowedDomains") or []), *prev_domains]))
            merged[slug] = {
                "slug": slug,
                "name": prev.get("name") or seed["name"],
                "shortName": prev.get("shortName") or seed["shortName"],
                "institutionType": prev.get("institutionType") or seed["institutionType"],
                "conductsAdmissionTest": seed.get("conductsAdmissionTest", True),
                "exclusionReason": seed.get("exclusionReason") or prev.get("exclusionReason"),
                "websiteUrl": prev.get("websiteUrl") or seed["websiteUrl"],
                "admissionPortalUrl": prev_portal or seed["admissionPortalUrl"],
                "noticeBoardUrls": notice_urls,
                "allowedDomains": allowed_domains,
                "discoverySource": prev.get("discoverySource") or "curated-seed",
                "verificationStatus": prev.get("verificationStatus") or "verified",
                "monitoringEnabled": seed.get("monitoringEnabled", prev.get("monitoringEnabled", seed.get("conductsAdmissionTest", True))),
                "logoFilename": seed.get("logoFilename") or prev.get("logoFilename"),
                "lastScannedAt": prev.get("lastScannedAt"),
                "lastSuccessAt": prev.get("lastSuccessAt"),
                "lastStatus": prev.get("lastStatus") or "pending",
                "lastError": prev.get("lastError"),
                "consecutiveFailures": int(prev.get("consecutiveFailures") or 0),
            }

    # Merge any official URLs / requirement sources from data.js so nothing already tracked is ever dropped.
    for exam in _load_data_exams(data_path):
        if not isinstance(exam, dict):
            continue
        matched_slug = _match_seed_slug(exam, seed_by_domain, seed_by_short)
        official_url = str(exam.get("officialUrl") or "").strip()
        req_url = str(exam.get("requirementsSource") or "").strip()
        if matched_slug and matched_slug in merged:
            entry = merged[matched_slug]
            extra_urls = [u for u in (official_url, req_url) if u.startswith("https://")]
            entry["noticeBoardUrls"] = list(dict.fromkeys([*(entry.get("noticeBoardUrls") or []), *extra_urls]))
            entry["allowedDomains"] = list(
                dict.fromkeys([*(entry.get("allowedDomains") or []), *infer_allowed_domains(extra_urls)])
            )
        else:
            name = str(exam.get("universityName") or "").strip()
            short = str(exam.get("universityShortName") or "").strip() or name[:12]
            if not name:
                continue
            slug = slugify_university(short or name)
            conducts, reason = classify_admission_test_eligibility(name)
            urls = [u for u in (official_url, req_url) if u.startswith("https://")]
            prev = merged.get(slug, {})
            merged[slug] = {
                "slug": slug,
                "name": prev.get("name") or name,
                "shortName": prev.get("shortName") or short,
                "institutionType": prev.get("institutionType") or str(exam.get("admissionType") or "Public"),
                "conductsAdmissionTest": conducts,
                "exclusionReason": reason,
                "websiteUrl": prev.get("websiteUrl") or official_url,
                "admissionPortalUrl": prev.get("admissionPortalUrl") or official_url,
                "noticeBoardUrls": list(dict.fromkeys([*(prev.get("noticeBoardUrls") or []), *urls])),
                "allowedDomains": list(dict.fromkeys([*(prev.get("allowedDomains") or []), *infer_allowed_domains(urls)])),
                "discoverySource": prev.get("discoverySource") or "data-js-sync",
                "verificationStatus": prev.get("verificationStatus") or "verified",
                "monitoringEnabled": conducts,
                "logoFilename": prev.get("logoFilename"),
                "lastScannedAt": prev.get("lastScannedAt"),
                "lastSuccessAt": prev.get("lastSuccessAt"),
                "lastStatus": prev.get("lastStatus") or "pending",
                "lastError": prev.get("lastError"),
                "consecutiveFailures": int(prev.get("consecutiveFailures") or 0),
            }

    universities = sorted(merged.values(), key=lambda x: (not x.get("conductsAdmissionTest", True), x["name"].lower()))
    active_count = sum(1 for u in universities if u.get("conductsAdmissionTest") and u.get("monitoringEnabled"))
    excluded_count = sum(1 for u in universities if not u.get("conductsAdmissionTest"))

    payload = {
        "version": 1,
        "timezone": "Asia/Dhaka",
        "updatedAt": datetime.now(DHAKA_TZ).isoformat(timespec="seconds"),
        "lastDiscoveryAt": existing_meta.get("lastDiscoveryAt"),
        "totalCount": len(universities),
        "activeMonitoredCount": active_count,
        "excludedNonTestCount": excluded_count,
        "universities": universities,
    }
    return payload


def load_registry(registry_path: Path = REGISTRY_FILE, data_path: Path = DATA_FILE) -> dict[str, Any]:
    return ensure_registry(registry_path=registry_path, data_path=data_path)


def save_registry(registry: dict[str, Any], registry_path: Path = REGISTRY_FILE) -> None:
    universities = registry.get("universities") or []
    registry["updatedAt"] = datetime.now(DHAKA_TZ).isoformat(timespec="seconds")
    registry["totalCount"] = len(universities)
    registry["activeMonitoredCount"] = sum(
        1 for u in universities if u.get("conductsAdmissionTest") and u.get("monitoringEnabled")
    )
    registry["excludedNonTestCount"] = sum(1 for u in universities if not u.get("conductsAdmissionTest"))
    registry_path.write_text(json.dumps(registry, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
