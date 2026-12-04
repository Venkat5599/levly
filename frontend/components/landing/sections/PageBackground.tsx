// Soft frosted-grey wash behind the top of the page (no raster art).
export default function PageBackground() {
  return <div className="page-background lv-page-bg h-[2300px] md:h-[2850px] w-full overflow-hidden absolute top-0 left-0 -z-10 select-none pointer-events-none" aria-hidden="true"></div>;
}
