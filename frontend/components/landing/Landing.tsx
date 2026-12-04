import HeaderBar from "@/components/landing/sections/HeaderBar";
import PageBackground from "@/components/landing/sections/PageBackground";
import Hero from "@/components/landing/sections/Hero";
import LiveStatus from "@/components/landing/sections/LiveStatus";
import AlsoAvailable from "@/components/landing/sections/AlsoAvailable";
import Why from "@/components/landing/sections/Why";
import HowItWorks from "@/components/landing/sections/HowItWorks";
import LiveProof from "@/components/landing/sections/LiveProof";
import TryIt from "@/components/landing/sections/TryIt";
import Surfaces from "@/components/landing/sections/Surfaces";
import EnsSection from "@/components/landing/sections/EnsSection";
import HederaSection from "@/components/landing/sections/HederaSection";
import Features from "@/components/landing/sections/Features";
import Checks from "@/components/landing/sections/Checks";
import Faq from "@/components/landing/sections/Faq";
import GetStarted from "@/components/landing/sections/GetStarted";
import Simpler from "@/components/landing/sections/Simpler";
import Footer from "@/components/landing/sections/Footer";

export default function Landing() {
  return (
    <div className="lv-site">
      <HeaderBar />
      <PageBackground />
      <Hero />
      <LiveStatus />
      <AlsoAvailable />
      <Why />
      <HowItWorks />
      <LiveProof />
      <TryIt />
      <Surfaces />
      <EnsSection />
      <HederaSection />
      <Features />
      <Checks />
      <Faq />
      <GetStarted />
      <Simpler />
      <Footer />
    </div>
  );
}
