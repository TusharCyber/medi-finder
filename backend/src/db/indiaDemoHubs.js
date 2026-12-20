// Pan-India demo pharmacies covering ALL 28 States + 8 Union Territories (36 regions total)
// Every coordinate is on real land within India bounds (lat: 6.5..37.1, lng: 68.1..97.4).

const INDIA_STATES_AND_UTS = [
  'Andhra Pradesh',
  'Arunachal Pradesh',
  'Assam',
  'Bihar',
  'Chhattisgarh',
  'Goa',
  'Gujarat',
  'Haryana',
  'Himachal Pradesh',
  'Jharkhand',
  'Karnataka',
  'Kerala',
  'Madhya Pradesh',
  'Maharashtra',
  'Manipur',
  'Meghalaya',
  'Mizoram',
  'Nagaland',
  'Odisha',
  'Punjab',
  'Rajasthan',
  'Sikkim',
  'Tamil Nadu',
  'Telangana',
  'Tripura',
  'Uttar Pradesh',
  'Uttarakhand',
  'West Bengal',
  // 8 Union Territories
  'Andaman and Nicobar Islands',
  'Chandigarh',
  'Dadra and Nagar Haveli and Daman and Diu',
  'Delhi',
  'Jammu and Kashmir',
  'Ladakh',
  'Lakshadweep',
  'Puducherry',
];

const REGION_BY_STATE = {
  // North
  'Jammu and Kashmir': 'North',
  Ladakh: 'North',
  'Himachal Pradesh': 'North',
  Uttarakhand: 'North',
  Punjab: 'North',
  Chandigarh: 'North',
  Haryana: 'North',
  Delhi: 'North',
  'Uttar Pradesh': 'North',
  Rajasthan: 'North',
  // West & Central
  Gujarat: 'West',
  'Dadra and Nagar Haveli and Daman and Diu': 'West',
  Maharashtra: 'West',
  Goa: 'West',
  'Madhya Pradesh': 'Central',
  Chhattisgarh: 'Central',
  // South
  Telangana: 'South',
  'Andhra Pradesh': 'South',
  Karnataka: 'South',
  'Tamil Nadu': 'South',
  Puducherry: 'South',
  Kerala: 'South',
  // East
  Bihar: 'East',
  Jharkhand: 'East',
  'West Bengal': 'East',
  Odisha: 'East',
  // Northeast
  Sikkim: 'Northeast',
  Assam: 'Northeast',
  Meghalaya: 'Northeast',
  'Arunachal Pradesh': 'Northeast',
  Nagaland: 'Northeast',
  Manipur: 'Northeast',
  Mizoram: 'Northeast',
  Tripura: 'Northeast',
  // Islands
  'Andaman and Nicobar Islands': 'Islands',
  Lakshadweep: 'Islands',
};

const RAW_HUBS = [
  // NORTH
  ['srinagar', 'Dr. Tariq Bhat', 'Dal Lake Pharmacy (Demo)', 'DL-JK-4001', 'Residency Road, Lal Chowk, Srinagar [Demo]', 'Srinagar', 'Jammu and Kashmir', '190001', '+911942451001', 34.0837, 74.7973, '08:00-22:00', false],
  ['jammu', 'Dr. Vikram Dogra', 'Tawi Care Chemist (Demo)', 'DL-JK-4002', 'Raghunath Bazaar, Jammu [Demo]', 'Jammu', 'Jammu and Kashmir', '180001', '+911912541002', 32.7266, 74.8570, '24 Hours', true],
  ['leh', 'Dr. Stanzin Dorjay', 'Himalayan Oxygen & Meds (Demo)', 'DL-LA-4003', 'Main Bazaar Road, Leh [Demo]', 'Leh', 'Ladakh', '194101', '+911982252003', 34.1526, 77.5771, '08:30-20:30', false],
  ['shimla', 'Dr. Neha Thakur', 'Ridge Apothecary Shimla (Demo)', 'DL-HP-4004', 'Mall Road, Shimla [Demo]', 'Shimla', 'Himachal Pradesh', '171001', '+911772651004', 31.1048, 77.1734, '08:00-22:00', false],
  ['dehradun', 'Dr. Rajat Rawat', 'Doon Valley Pharmacy (Demo)', 'DL-UK-4005', 'Rajpur Road, Dehradun [Demo]', 'Dehradun', 'Uttarakhand', '248001', '+911352711005', 30.3165, 78.0322, '24 Hours', true],
  ['amritsar', 'Dr. Harpreet Singh', 'Golden Medicos Amritsar (Demo)', 'DL-PB-4006', 'Hall Bazaar, Amritsar [Demo]', 'Amritsar', 'Punjab', '143001', '+911832541006', 31.6340, 74.8723, '08:00-23:00', false],
  ['ludhiana', 'Dr. Simran Gill', 'Sarabha Nagar Pharmacy (Demo)', 'DL-PB-4007', 'Ferozepur Road, Ludhiana [Demo]', 'Ludhiana', 'Punjab', '141001', '+911612401007', 30.9010, 75.8573, '24 Hours', true],
  ['chandigarh', 'Dr. Aman Verma', 'Sector 17 Care Rx (Demo)', 'DL-CH-4008', 'Sector 17 Plaza, Chandigarh [Demo]', 'Chandigarh', 'Chandigarh', '160017', '+911722701008', 30.7333, 76.7794, '24 Hours', true],
  ['gurugram', 'Dr. Pooja Yadav', 'Cyber City MedHub (Demo)', 'DL-HR-4009', 'DLF Phase 2, Gurugram [Demo]', 'Gurugram', 'Haryana', '122001', '+911242351009', 28.4595, 77.0266, '24 Hours', true],
  ['delhi_south', 'Dr. Karan Kapoor', 'Saket Clinical Pharmacy (Demo)', 'DL-DL-4010', 'Press Enclave Road, Saket, New Delhi [Demo]', 'New Delhi', 'Delhi', '110017', '+911129541010', 28.5245, 77.2066, '24 Hours', true],
  ['lucknow', 'Dr. Ayesha Rizvi', 'Hazratganj Apothecary (Demo)', 'DL-UP-4011', 'Mahatma Gandhi Marg, Hazratganj, Lucknow [Demo]', 'Lucknow', 'Uttar Pradesh', '226001', '+915222621011', 26.8467, 80.9462, '08:00-23:00', false],
  ['varanasi', 'Dr. Vivek Mishra', 'Kashi Wellness Chemist (Demo)', 'DL-UP-4012', 'Godowlia Crossing, Varanasi [Demo]', 'Varanasi', 'Uttar Pradesh', '221001', '+915422411012', 25.3176, 82.9739, '07:30-22:30', false],
  ['jaipur', 'Dr. Meenakshi Rathore', 'Pink City Rx Jaipur (Demo)', 'DL-RJ-4013', 'MI Road, Panch Batti, Jaipur [Demo]', 'Jaipur', 'Rajasthan', '302001', '+911412361013', 26.9124, 75.7873, '24 Hours', true],
  ['jaisalmer', 'Dr. Devendra Bhati', 'Thar Desert Chemist (Demo)', 'DL-RJ-4014', 'Hanuman Circle, Jaisalmer [Demo]', 'Jaisalmer', 'Rajasthan', '345001', '+912992251014', 26.9157, 70.9083, '08:00-21:30', false],

  // WEST & CENTRAL
  ['ahmedabad', 'Dr. Parth Shah', 'Sabarmati Care Rx (Demo)', 'DL-GJ-4015', 'CG Road, Navrangpura, Ahmedabad [Demo]', 'Ahmedabad', 'Gujarat', '380001', '+917926401015', 23.0225, 72.5714, '24 Hours', true],
  ['bhuj', 'Dr. Hetal Jadeja', 'Kutch Lifeline Pharmacy (Demo)', 'DL-GJ-4016', 'Station Road, Bhuj, Kutch [Demo]', 'Bhuj', 'Gujarat', '370001', '+912832221016', 23.2420, 69.6669, '08:00-22:00', false],
  ['daman', 'Dr. Rustom Patel', 'Nani Daman Chemist (Demo)', 'DL-DD-4017', 'Devka Road, Nani Daman [Demo]', 'Daman', 'Dadra and Nagar Haveli and Daman and Diu', '396210', '+912602251017', 20.3974, 72.8328, '08:00-22:00', false],
  ['silvassa', 'Dr. Sneha Desai', 'Silvassa Wellness Pharmacy (Demo)', 'DL-DD-4018', 'Kilvani Naka, Silvassa [Demo]', 'Silvassa', 'Dadra and Nagar Haveli and Daman and Diu', '396230', '+912602641018', 20.2763, 73.0083, '08:30-21:30', false],
  ['mumbai_andheri', 'Dr. Siddharth Joshi', 'Andheri Link Apothecary (Demo)', 'DL-MH-4019', 'Link Road, Andheri West, Mumbai [Demo]', 'Mumbai', 'Maharashtra', '400053', '+912226361019', 19.1136, 72.8697, '24 Hours', true],
  ['pune', 'Dr. Aditi Kulkarni', 'Deccan Gymkhana Pharmacy (Demo)', 'DL-MH-4020', 'FC Road, Deccan, Pune [Demo]', 'Pune', 'Maharashtra', '411001', '+912025531020', 18.5204, 73.8567, '07:30-23:00', false],
  ['nagpur', 'Dr. Pranav Deshpande', 'Zero Mile MedHub Nagpur (Demo)', 'DL-MH-4021', 'Sitabuldi Main Road, Nagpur [Demo]', 'Nagpur', 'Maharashtra', '440001', '+917122521021', 21.1458, 79.0882, '24 Hours', true],
  ['panaji', 'Dr. Clara Dsouza', 'Mandovi Chemist Panaji (Demo)', 'DL-GA-4022', '18th June Road, Panaji [Demo]', 'Panaji', 'Goa', '403001', '+918322221022', 15.4909, 73.8278, '08:00-22:30', false],
  ['bhopal', 'Dr. Ankur Tiwari', 'Upper Lake Care Rx (Demo)', 'DL-MP-4023', 'MP Nagar Zone 1, Bhopal [Demo]', 'Bhopal', 'Madhya Pradesh', '462001', '+917552551023', 23.2599, 77.4126, '24 Hours', true],
  ['indore', 'Dr. Ritu Chouhan', 'Vijay Nagar Medicos (Demo)', 'DL-MP-4024', 'AB Road, Vijay Nagar, Indore [Demo]', 'Indore', 'Madhya Pradesh', '452001', '+917312541024', 22.7196, 75.8577, '08:00-23:00', false],
  ['raipur', 'Dr. Deepak Sahu', 'Telibandha Pharmacy Raipur (Demo)', 'DL-CG-4025', 'GE Road, Raipur [Demo]', 'Raipur', 'Chhattisgarh', '492001', '+917712421025', 21.2514, 81.6296, '08:00-22:00', false],

  // SOUTH
  ['hyderabad', 'Dr. Srinivas Reddy', 'Banjara Care Apothecary (Demo)', 'DL-TS-4026', 'Road No 12, Banjara Hills, Hyderabad [Demo]', 'Hyderabad', 'Telangana', '500001', '+914023351026', 17.3850, 78.4867, '24 Hours', true],
  ['visakhapatnam', 'Dr. Lakshmi Prasad', 'Beach Road Pharmacy Vizag (Demo)', 'DL-AP-4027', 'RK Beach Road, Visakhapatnam [Demo]', 'Visakhapatnam', 'Andhra Pradesh', '530001', '+918912561027', 17.6868, 83.2185, '08:00-22:30', false],
  ['vijayawada', 'Dr. Ramesh Babu', 'MG Road MedHub Vijayawada (Demo)', 'DL-AP-4028', 'Bandar Road, Vijayawada [Demo]', 'Vijayawada', 'Andhra Pradesh', '520001', '+918662471028', 16.5062, 80.6480, '24 Hours', true],
  ['mysuru', 'Dr. Kavya Rao', 'Devaraja Urs Botanical Rx (Demo)', 'DL-KA-4029', 'Devaraja Urs Road, Mysuru [Demo]', 'Mysuru', 'Karnataka', '570001', '+918212421029', 12.2958, 76.6394, '24 Hours', true],
  ['mangaluru', 'Dr. Ashwin Shetty', 'Hampankatta Chemist (Demo)', 'DL-KA-4030', 'KS Rao Road, Mangaluru [Demo]', 'Mangaluru', 'Karnataka', '575001', '+918242421030', 12.9141, 74.8560, '08:00-22:00', false],
  ['chennai_tnagar', 'Dr. Sundar Rajan', 'Usman Road Care Pharmacy (Demo)', 'DL-TN-4031', 'Usman Road, T Nagar, Chennai [Demo]', 'Chennai', 'Tamil Nadu', '600017', '+914424341031', 13.0418, 80.2341, '24 Hours', true],
  ['coimbatore', 'Dr. Aravind Krishnan', 'Kovai Care Apothecary (Demo)', 'DL-TN-4032', 'Crosscut Road, Gandhipuram, Coimbatore [Demo]', 'Coimbatore', 'Tamil Nadu', '641012', '+914222491032', 11.0168, 76.9674, '24 Hours', true],
  ['madurai', 'Dr. Meena Sundaram', 'Meenakshi Care Chemist (Demo)', 'DL-TN-4033', 'West Tower Street, Madurai [Demo]', 'Madurai', 'Tamil Nadu', '625001', '+914522341033', 9.9252, 78.1198, '07:30-22:30', false],
  ['kanyakumari', 'Dr. Muthu Krishnan', 'Cape Comorin Pharmacy (Demo)', 'DL-TN-4034', 'Sannathi Street, Kanyakumari [Demo]', 'Kanyakumari', 'Tamil Nadu', '629702', '+914652246034', 8.0883, 77.5385, '08:00-21:30', false],
  ['puducherry', 'Dr. Celine Marie', 'Promenade Apothecary (Demo)', 'DL-PY-4035', 'Mission Street, White Town, Puducherry [Demo]', 'Puducherry', 'Puducherry', '605001', '+914132331035', 11.9416, 79.8083, '08:00-22:30', false],
  ['kochi', 'Dr. Arjun Menon', 'Marine Drive Meds Kochi (Demo)', 'DL-KL-4036', 'MG Road, Ernakulam, Kochi [Demo]', 'Kochi', 'Kerala', '682001', '+914842361036', 9.9312, 76.2673, '24 Hours', true],
  ['thiruvananthapuram', 'Dr. Lekshmi Nair', 'Statue Junction Pharmacy (Demo)', 'DL-KL-4037', 'MG Road, Palayam, Thiruvananthapuram [Demo]', 'Thiruvananthapuram', 'Kerala', '695001', '+914712461037', 8.5241, 76.9366, '07:30-22:30', false],

  // EAST
  ['patna', 'Dr. Alok Sinha', 'Boring Road Care Pharmacy (Demo)', 'DL-BR-4038', 'Boring Road Crossing, Patna [Demo]', 'Patna', 'Bihar', '800001', '+916122521038', 25.5941, 85.1376, '24 Hours', true],
  ['ranchi', 'Dr. Swati Oraon', 'Main Road MedHub Ranchi (Demo)', 'DL-JH-4039', 'Mahatma Gandhi Marg, Ranchi [Demo]', 'Ranchi', 'Jharkhand', '834001', '+916512201039', 23.3441, 85.3096, '08:00-22:00', false],
  ['kolkata', 'Dr. Soumya Chatterjee', 'Park Street Apothecary (Demo)', 'DL-WB-4040', 'Park Street, Kolkata [Demo]', 'Kolkata', 'West Bengal', '700001', '+913322291040', 22.5726, 88.3639, '24 Hours', true],
  ['siliguri', 'Dr. Anirban Sen', 'Hill Cart Road Pharmacy (Demo)', 'DL-WB-4041', 'Sevoke Road, Siliguri [Demo]', 'Siliguri', 'West Bengal', '734001', '+913532431041', 26.7271, 88.3953, '08:00-22:30', false],
  ['bhubaneswar', 'Dr. Subhashree Patnaik', 'Janpath Care Rx Bhubaneswar (Demo)', 'DL-OR-4042', 'Saheed Nagar, Janpath, Bhubaneswar [Demo]', 'Bhubaneswar', 'Odisha', '751001', '+916742541042', 20.2961, 85.8245, '24 Hours', true],

  // NORTHEAST
  ['gangtok', 'Dr. Pema Bhutia', 'MG Marg Alpine Pharmacy (Demo)', 'DL-SK-4043', 'Mahatma Gandhi Marg, Gangtok [Demo]', 'Gangtok', 'Sikkim', '737101', '+913592202043', 27.3314, 88.6138, '08:00-21:00', false],
  ['guwahati', 'Dr. Kaushik Bora', 'GS Road Care Pharmacy (Demo)', 'DL-AS-4044', 'GS Road, Christian Basti, Guwahati [Demo]', 'Guwahati', 'Assam', '781001', '+913612341044', 26.1445, 91.7362, '24 Hours', true],
  ['dibrugarh', 'Dr. Manash Gogoi', 'Upper Assam MedHub (Demo)', 'DL-AS-4045', 'Thana Chariali, Dibrugarh [Demo]', 'Dibrugarh', 'Assam', '786001', '+913732321045', 27.4728, 94.9120, '08:00-21:30', false],
  ['shillong', 'Dr. Evanora Lyngdoh', 'Police Bazaar Chemist (Demo)', 'DL-ML-4046', 'Police Bazaar, Shillong [Demo]', 'Shillong', 'Meghalaya', '793001', '+913642221046', 25.5788, 91.8933, '08:00-21:00', false],
  ['itanagar', 'Dr. Tashi Tsering', 'Naharlagun Care Pharmacy (Demo)', 'DL-AR-4047', 'Zero Point, Itanagar [Demo]', 'Itanagar', 'Arunachal Pradesh', '791111', '+913602211047', 27.0844, 93.6053, '08:00-21:00', false],
  ['tawang', 'Dr. Dorjee Khandu', 'Monpa Valley Meds Tawang (Demo)', 'DL-AR-4048', 'Old Market, Tawang [Demo]', 'Tawang', 'Arunachal Pradesh', '790104', '+913794222048', 27.5861, 91.8594, '08:30-20:00', false],
  ['kohima', 'Dr. Kevise Angami', 'Naga Hills Pharmacy Kohima (Demo)', 'DL-NL-4049', 'Main Town, Kohima [Demo]', 'Kohima', 'Nagaland', '797001', '+913702241049', 25.6751, 94.1086, '08:00-20:30', false],
  ['imphal', 'Dr. Tomba Singh', 'Paona Bazaar Care Rx (Demo)', 'DL-MN-4050', 'Paona Bazaar, Imphal [Demo]', 'Imphal', 'Manipur', '795001', '+913852451050', 24.8170, 93.9368, '08:00-21:00', false],
  ['aizawl', 'Dr. Lalrinpuii Sailo', 'Zarkawt Pharmacy Aizawl (Demo)', 'DL-MZ-4051', 'Bara Bazaar, Zarkawt, Aizawl [Demo]', 'Aizawl', 'Mizoram', '796001', '+913892321051', 23.7271, 92.7176, '08:00-20:30', false],
  ['agartala', 'Dr. Debabrata Roy', 'Battala Health Hub Agartala (Demo)', 'DL-TR-4052', 'HG Basak Road, Agartala [Demo]', 'Agartala', 'Tripura', '799001', '+913812321052', 23.8315, 91.2868, '08:00-22:00', false],

  // ISLANDS
  ['portblair', 'Dr. Naveen Kumar', 'Island Care Apothecary (Demo)', 'DL-AN-4053', 'Aberdeen Bazaar, Sri Vijaya Puram (Port Blair) [Demo]', 'Sri Vijaya Puram', 'Andaman and Nicobar Islands', '744101', '+913192232053', 11.6234, 92.7265, '08:00-21:30', false],
  ['kavaratti', 'Dr. Fathima Beevi', 'Coral Atoll Pharmacy Kavaratti (Demo)', 'DL-LD-4054', 'Jetty Road, Kavaratti [Demo]', 'Kavaratti', 'Lakshadweep', '682555', '+914896262054', 10.5667, 72.6417, '08:00-21:00', false],
];

const MED_GROUPS = [
  [0, 4, 7, 10, 13, 16, 19, 22, 26, 30],
  [0, 1, 5, 8, 11, 14, 17, 20, 24, 28, 30],
  [2, 4, 6, 9, 10, 15, 18, 21, 23, 29, 30],
  [0, 3, 5, 7, 12, 13, 16, 19, 25, 27, 30],
];

const INDIA_DEMO_HUBS = RAW_HUBS.map((row, idx) => {
  const [
    slug,
    ownerName,
    pharmacyName,
    license,
    address,
    city,
    state,
    pincode,
    phone,
    lat,
    lng,
    openingHours,
    is24Hours,
  ] = row;

  if (lat < 6.5 || lat > 37.1 || lng < 68.1 || lng > 97.4) {
    throw new Error(`Invalid India coordinate for ${slug}: (${lat}, ${lng})`);
  }

  const group = MED_GROUPS[idx % MED_GROUPS.length];
  const items = group.map((medIdx, pos) => {
    // Give varied stock_status across hubs: in_stock, low_stock (<=5), and out_of_stock (0)
    let qty = 18 + ((idx * 7 + pos * 5) % 42);
    if ((idx + pos) % 9 === 0) qty = 3; // low_stock
    if ((idx + pos) % 13 === 0) qty = 0; // out_of_stock
    const price = Number((24 + ((medIdx * 11 + idx * 3) % 185)).toFixed(2));
    return { idx: medIdx, qty, price };
  });

  return {
    slug,
    ownerName,
    pharmacyName,
    license,
    address,
    city,
    state,
    pincode,
    country: 'India',
    phone,
    lat,
    lng,
    openingHours,
    is24Hours,
    items,
  };
});

module.exports = {
  INDIA_STATES_AND_UTS,
  REGION_BY_STATE,
  INDIA_DEMO_HUBS,
};
