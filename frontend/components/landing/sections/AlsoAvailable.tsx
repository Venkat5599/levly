import { ChevronRight, LevlyMark } from "@/components/landing/icons";

export default function AlsoAvailable() {
  return (
    <div className="mx-auto max-w-936 px-16">
      <a href="#how-it-works" className="group mt-24 flex items-center justify-between rounded-full py-16 px-20 text-14 text-body-light-loud hover:bg-gradient-to-tl bg-[#3737370B] hover:bg-[#37373711]">
        <div className="flex items-center gap-8">
          <LevlyMark size={24} className="w-24 h-24 mr-6 shrink-0" />
          <div className="text-center lg:text-left text-balance">
            {"In one line: "}
            <span className="ml-4 font-600 mr-4 lg:mr-0">a lower signed quote</span>
            {" for the same product refunds every earlier buyer, in the same transaction"}
            <ChevronRight className="inline-block align-bottom lg:hidden" />
          </div>
        </div>
        <span className="hidden lg:flex items-center gap-4 group-hover:text-body-light-loud">
          <span className="inline">See how</span>
          <ChevronRight />
        </span>
      </a>
    </div>
  );
}
