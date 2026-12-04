import HeaderBar from "@/components/landing/sections/HeaderBar";
import PageBackground from "@/components/landing/sections/PageBackground";
import Hero from "@/components/landing/sections/Hero";
import LiveStatus from "@/components/landing/sections/LiveStatus";
import Why from "@/components/landing/sections/Why";
import HowItWorks from "@/components/landing/sections/HowItWorks";
import Checks from "@/components/landing/sections/Checks";
import LiveProof from "@/components/landing/sections/LiveProof";
import OptIn from "@/components/landing/sections/OptIn";
import EnsSection from "@/components/landing/sections/EnsSection";
import HederaSection from "@/components/landing/sections/HederaSection";
import Faq from "@/components/landing/sections/Faq";
import GetStarted from "@/components/landing/sections/GetStarted";
import Footer from "@/components/landing/sections/Footer";

// Promise, the problem, how it works and who gets what, then the evidence (live totals above,
// the recorded run, the measured results), then ENS and Hedera, questions and the way in.
export default function Landing() {
  return (
    <div className="lv-site">
      <HeaderBar />
      <PageBackground />
      <Hero />
      <LiveStatus />
      <Why />
      <HowItWorks />
      <Checks />
      <LiveProof />
      <OptIn />
      <EnsSection />
      <HederaSection />
      <Faq />
      <GetStarted />
      <Footer />
    </div>
  );
}
