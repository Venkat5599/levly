import Wall from "@/components/landing/wall/Wall";
import SectionHead from "./SectionHead";

// The mechanism, one rule at a time: an illustrated view above a dock of six.
export default function Surfaces() {
  return (
    <section id="mechanism" className="lv-sec lv-sec-wall overflow-x-clip">
      <div className="lv-wrap">
        <SectionHead label="Mechanism" title="One price per product, enforced at settlement" lead="Pick a rule below to see what the Levly contract does with it." />
      </div>
      <Wall />
    </section>
  );
}
