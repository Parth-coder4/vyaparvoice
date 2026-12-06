/**
 * Local deterministic/random Indian customer name & walk-in ID generator.
 * Mixed regions (North, South, West, East, Central) and mixed genders.
 * Zero network calls, zero LLM usage.
 */

export const INDIAN_FIRST_NAMES: readonly string[] = [
  // North & Central (Male)
  "Aarav",
  "Vivaan",
  "Aditya",
  "Vihaan",
  "Arjun",
  "Reyansh",
  "Ayaan",
  "Krishna",
  "Ishaan",
  "Shaurya",
  "Atharv",
  "Kabir",
  "Rohan",
  "Rahul",
  "Amit",
  "Vikas",
  "Rajesh",
  "Suresh",
  "Mahesh",
  "Deepak",
  "Pankaj",
  "Manish",
  "Gaurav",
  "Nikhil",
  "Harsh",
  "Prashant",
  "Alok",
  "Tarun",
  "Sumit",
  "Varun",
  // North & Central (Female)
  "Ananya",
  "Diya",
  "Sanya",
  "Priya",
  "Neha",
  "Pooja",
  "Kavita",
  "Sunita",
  "Rekha",
  "Meena",
  "Simran",
  "Rashi",
  "Nisha",
  "Shikha",
  "Aarti",
  "Kiran",
  "Seema",
  "Vandana",
  "Archana",
  "Jyoti",
  // Punjabi / Sikh (Mixed)
  "Harpreet",
  "Gurpreet",
  "Jaspreet",
  "Manpreet",
  "Taranjit",
  "Navjot",
  "Simranjeet",
  "Amandeep",
  "Kuldeep",
  "Parminder",
  // South (Tamil, Telugu, Kannada, Malayalam - Mixed)
  "Karthik",
  "Vignesh",
  "Arvind",
  "Balaji",
  "Senthil",
  "Murugan",
  "Praveen",
  "Venkatesh",
  "Srinivas",
  "Naveen",
  "Harish",
  "Ramesh",
  "Surya",
  "Kiranmayi",
  "Divya",
  "Lakshmi",
  "Keerthana",
  "Kavya",
  "Nandini",
  "Shruti",
  "Anitha",
  "Padma",
  "Meenakshi",
  "Deepthi",
  "Aishwarya",
  "Revathi",
  "Sowmya",
  "Lavanya",
  "Bhavana",
  "Ramya",
  // West (Marathi, Gujarati, Rajasthani - Mixed)
  "Siddharth",
  "Omkar",
  "Pranav",
  "Tejas",
  "Chinmay",
  "Devansh",
  "Jayesh",
  "Bhavesh",
  "Hitesh",
  "Krunal",
  "Parth",
  "Chirag",
  "Sneha",
  "Pallavi",
  "Rutuja",
  "Prajakta",
  "Kinjal",
  "Hetvi",
  "Riddhi",
  "Komal",
  // East & Northeast (Bengali, Odia, Assamese - Mixed)
  "Soumya",
  "Anirban",
  "Subham",
  "Ritwik",
  "Arnab",
  "Debashish",
  "Biswajit",
  "Pratik",
  "Tanmoy",
  "Ankita",
  "Poulomi",
  "Arpita",
  "Madhumita",
  "Swati",
  "Ipsita",
  "Rituparna",
  "Sreoshi",
  "Debolina",
  "Monali",
  "Ananya-B",
].map((n) => (n === "Ananya-B" ? "Sohini" : n));

export const INDIAN_SURNAMES: readonly string[] = [
  // North & Central
  "Sharma",
  "Verma",
  "Gupta",
  "Agarwal",
  "Bansal",
  "Garg",
  "Goyal",
  "Singhal",
  "Jain",
  "Mishra",
  "Tiwari",
  "Pandey",
  "Dubey",
  "Shukla",
  "Tripathi",
  "Saxena",
  "Srivastava",
  "Chauhan",
  "Yadav",
  "Saini",
  // Rajasthan & Punjab
  "Rathore",
  "Shekhawat",
  "Meena",
  "Choudhary",
  "Khandelwal",
  "Singh",
  "Kaur",
  "Gill",
  "Sandhu",
  "Bhatia",
  // West (Gujarat & Maharashtra)
  "Patel",
  "Shah",
  "Desai",
  "Mehta",
  "Joshi",
  "Kulkarni",
  "Deshmukh",
  "Patil",
  "Pawar",
  "Shinde",
  "Jadhav",
  "Sawant",
  // South
  "Iyer",
  "Iyengar",
  "Krishnan",
  "Subramanian",
  "Sundaram",
  "Natarajan",
  "Pillai",
  "Nair",
  "Menon",
  "Nambiar",
  "Reddy",
  "Rao",
  "Naidu",
  "Gowda",
  "Hegde",
  "Shetty",
  "Bhat",
  "Kamath",
  // East
  "Chatterjee",
  "Banerjee",
  "Mukherjee",
  "Ghosh",
  "Bose",
  "Sen",
  "Das",
  "Dutta",
  "Chakraborty",
  "Roy",
];

const ID_ALPHABET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";

export interface GeneratedIndianCustomer {
  firstName: string;
  surname: string;
  fullName: string;
  customerId: string;
  formattedNameWithId: string;
}

/**
 * Generates a walk-in customer ID in the format CUST-XXXXXX.
 */
export function generateCustomerId(rng: () => number = Math.random): string {
  let code = "";
  for (let i = 0; i < 6; i += 1) {
    const idx = Math.floor(rng() * ID_ALPHABET.length) % ID_ALPHABET.length;
    code += ID_ALPHABET[idx];
  }
  return `CUST-${code}`;
}

/**
 * Picks a random Indian full name from the local list and generates a CUST-XXXXXX bill ID.
 */
export function pickRandomIndianName(
  rng: () => number = Math.random
): GeneratedIndianCustomer {
  const firstIdx = Math.floor(rng() * INDIAN_FIRST_NAMES.length) % INDIAN_FIRST_NAMES.length;
  const surIdx = Math.floor(rng() * INDIAN_SURNAMES.length) % INDIAN_SURNAMES.length;
  const firstName = INDIAN_FIRST_NAMES[firstIdx];
  const surname = INDIAN_SURNAMES[surIdx];
  const fullName = `${firstName} ${surname}`;
  const customerId = generateCustomerId(rng);
  return {
    firstName,
    surname,
    fullName,
    customerId,
    formattedNameWithId: `${fullName} (${customerId})`,
  };
}
