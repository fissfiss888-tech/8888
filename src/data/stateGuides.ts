// Per-state online portal used to apply, log in, and manage SNAP/EBT.
// Sourced from each state's official agency websites.

export interface StateGuide {
  portalName: string;
  portalUrl: string;
}

export const STATE_GUIDES: Record<string, StateGuide> = {
  alabama: { portalName: "MyDHR", portalUrl: "https://mydhr.alabama.gov" },
  alaska: { portalName: "MyAlaska", portalUrl: "https://my.alaska.gov" },
  arizona: { portalName: "Health-e-Arizona Plus", portalUrl: "https://www.healthearizonaplus.gov" },
  arkansas: { portalName: "Access Arkansas", portalUrl: "https://access.arkansas.gov" },
  california: { portalName: "BenefitsCal", portalUrl: "https://benefitscal.com" },
  colorado: { portalName: "Colorado PEAK", portalUrl: "https://peak.my.colorado.gov" },
  connecticut: { portalName: "ConneCT", portalUrl: "https://connect.ct.gov" },
  delaware: { portalName: "Delaware ASSIST", portalUrl: "https://assist.dhss.delaware.gov" },
  "district-of-columbia": {
    portalName: "District Direct",
    portalUrl: "https://districtdirect.dc.gov",
  },
  florida: {
    portalName: "MyACCESS Florida",
    portalUrl:
      "https://www.myflfamilies.com/services/public-assistance/access-florida-food-medical-assistance-cash",
  },
  georgia: { portalName: "Georgia Gateway", portalUrl: "https://gateway.ga.gov" },
  hawaii: { portalName: "Hawaii MyBenefits", portalUrl: "https://medical.mybenefits.hawaii.gov" },
  idaho: { portalName: "idalink", portalUrl: "https://idalink.idaho.gov" },
  illinois: { portalName: "ABE Illinois", portalUrl: "https://abe.illinois.gov" },
  indiana: { portalName: "FSSA Benefits Portal", portalUrl: "https://fssabenefits.in.gov" },
  iowa: {
    portalName: "Iowa HHS Services Portal",
    portalUrl: "https://hhs.iowa.gov/food-assistance",
  },
  kansas: {
    portalName: "DCF Self-Service Portal",
    portalUrl: "https://www.dcf.ks.gov/services/ees",
  },
  kentucky: { portalName: "kynect Benefits", portalUrl: "https://kynect.ky.gov" },
  louisiana: { portalName: "LA CAFÉ", portalUrl: "https://www.dcfs.louisiana.gov/page/lacafe" },
  maine: { portalName: "My Maine Connection", portalUrl: "https://www1.maine.gov/benefits" },
  maryland: { portalName: "myMDTHINK", portalUrl: "https://mymdthink.maryland.gov" },
  massachusetts: { portalName: "DTAConnect", portalUrl: "https://dtaconnect.eohhs.mass.gov" },
  michigan: { portalName: "MI Bridges", portalUrl: "https://newmibridges.michigan.gov" },
  minnesota: { portalName: "MNbenefits", portalUrl: "https://mnbenefits.mn.gov" },
  mississippi: { portalName: "MDHS Access", portalUrl: "https://www.mdhs.ms.gov" },
  missouri: { portalName: "MyDSS", portalUrl: "https://mydss.mo.gov" },
  montana: { portalName: "apply.mt.gov", portalUrl: "https://apply.mt.gov" },
  nebraska: {
    portalName: "ACCESSNebraska",
    portalUrl: "https://dhhs.ne.gov/Pages/ACCESSNebraska.aspx",
  },
  nevada: { portalName: "Access Nevada", portalUrl: "https://accessnevada.dwss.nv.gov" },
  "new-hampshire": { portalName: "NH EASY", portalUrl: "https://nheasy.nh.gov" },
  "new-jersey": { portalName: "NJHelps / MyNJHelps", portalUrl: "https://www.njhelps.org" },
  "new-mexico": { portalName: "YES New Mexico", portalUrl: "https://www.yes.state.nm.us" },
  "new-york": {
    portalName: "myBenefits (ACCESS HRA in NYC)",
    portalUrl: "https://mybenefits.ny.gov",
  },
  "north-carolina": { portalName: "ePASS", portalUrl: "https://epass.nc.gov" },
  "north-dakota": {
    portalName: "ND Self Service Portal",
    portalUrl: "https://applyforhelp.nd.gov",
  },
  ohio: { portalName: "Ohio Benefits", portalUrl: "https://benefits.ohio.gov" },
  oklahoma: { portalName: "OKDHSLive", portalUrl: "https://www.okdhslive.org" },
  oregon: { portalName: "ONE Oregon", portalUrl: "https://one.oregon.gov" },
  pennsylvania: { portalName: "COMPASS", portalUrl: "https://www.compass.state.pa.us" },
  "rhode-island": { portalName: "HealthyRhode", portalUrl: "https://healthyrhode.ri.gov" },
  "south-carolina": { portalName: "SC DSS Benefits Portal", portalUrl: "https://dss.sc.gov" },
  "south-dakota": { portalName: "South Dakota MyDSS", portalUrl: "https://dss.sd.gov" },
  tennessee: { portalName: "One DHS", portalUrl: "https://onedhs.tn.gov" },
  texas: { portalName: "YourTexasBenefits", portalUrl: "https://www.yourtexasbenefits.com" },
  utah: { portalName: "myCase Utah", portalUrl: "https://jobs.utah.gov/mycase" },
  vermont: { portalName: "MyBenefits Vermont", portalUrl: "https://mybenefits.vermont.gov" },
  virginia: { portalName: "CommonHelp", portalUrl: "https://commonhelp.virginia.gov" },
  washington: {
    portalName: "Washington Connection",
    portalUrl: "https://www.washingtonconnection.org",
  },
  "west-virginia": { portalName: "inROADS", portalUrl: "https://inroads.wvdhhr.org" },
  wisconsin: { portalName: "ACCESS Wisconsin", portalUrl: "https://access.wisconsin.gov" },
  wyoming: { portalName: "Wyoming WES", portalUrl: "https://wesystem.wyo.gov" },
};

export function getStateGuide(slug: string): StateGuide | undefined {
  return STATE_GUIDES[slug];
}
