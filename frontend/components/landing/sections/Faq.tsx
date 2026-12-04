import FaqList from "@/components/landing/wall/FaqList";
import { REPO } from "@/components/landing/site";
import SectionHead from "./SectionHead";

export default function Faq() {
  return (
    <section id="faq" className="lv-sec">
      <div className="lv-wrap">
        <SectionHead label="FAQ" title="Questions and answers" />
      </div>
      <FaqList />
      <div className="flex flex-wrap py-16 px-32 justify-center gap-4 mt-42">
        <div className="text-12/22 text-body-light-muted">More questions? Read the</div>
        <a href={`${REPO}#readme`} className="px-5 rounded-6 bg-body-light-bg-ghost transition-all hover:bg-body-light-bg-muted" target="_blank" rel="noopener">
          <div className="text-14/22 font-500 tracking-[-0.14px] text-body-light-loud">README</div>
        </a>
      </div>
    </section>
  );
}
