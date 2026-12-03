import "@/components/landing/landing.css";
import "@/components/landing/levly.css";
import { LevlyMark } from "@/components/landing/icons";

export default function NotFound() {
  return (
    <main className="lv-lost">
      <div>
        <LevlyMark size={56} className="mx-auto" />
        <h1>Nothing at this address.</h1>
        <p>This page does not exist. The mechanism, the roles and the FAQ are on the home page.</p>
        <a href="/">
          <button aria-label="Home" className="rounded-full relative button block transition-all duration-[200ms] active:duration-[50ms] button-primary px-16 py-7 mx-auto">
            <span className="flex items-center gap-4 justify-center text-label-normal text-body-dark-label">Back to Levly</span>
          </button>
        </a>
      </div>
    </main>
  );
}
