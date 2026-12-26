import type { Metadata } from "next";
import { LandingHome } from "@/components/home/LandingHome";

export const metadata: Metadata = {
  title: "Vyapaar Voice — Voice-First Retail POS, OCR Stock & Khata",
  description:
    "Speak orders in Hinglish, scan supplier bills into batch-tracked stock, track expiries, and manage tamper-evident Udhaar khata on mobile and web.",
};

export default function HomePage() {
  return <LandingHome />;
}
