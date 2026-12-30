const NAV_LINKS = [
  { label: "Approach", href: "https://www.committedcitizens.co.uk/#approach" },
  { label: "Outcomes", href: "https://www.committedcitizens.co.uk/#outcomes" },
  { label: "Insights", href: "https://www.committedcitizens.co.uk/insights" },
  { label: "About", href: "https://www.committedcitizens.co.uk/about" },
  { label: "Contact", href: "https://www.committedcitizens.co.uk/contact" },
] as const;

export function CcBrandHeader() {
  return (
    <header className="w-full border-b border-[#181716]/10 bg-[#e3dcdc]">
      <div className="mx-auto flex max-w-[1180px] flex-wrap items-center justify-between gap-4 px-6 py-4 lg:px-8 lg:py-5">
        <a
          href="https://www.committedcitizens.co.uk/"
          target="_blank"
          rel="noreferrer"
          className="group inline-flex items-center gap-2.5 text-[#181716] transition-opacity hover:opacity-80"
        >
          <svg
            width="36"
            height="36"
            viewBox="0 0 36 36"
            fill="none"
            aria-hidden="true"
            className="h-9 w-9 shrink-0"
          >
            <path d="M17.5 1A17 17 0 0 0 17.5 35Z" fill="#181716" />
            <circle cx="24" cy="18" r="10" fill="#181716" />
            <circle cx="24" cy="18" r="5" fill="#e3dcdc" />
          </svg>
          <span className="font-cc-display flex flex-col text-[19px] font-bold leading-[0.92] tracking-[-0.03em]">
            <span>Committed</span>
            <span className="italic">Citizens</span>
          </span>
        </a>

        <nav
          aria-label="Committed Citizens navigation"
          className="inline-flex max-w-full flex-wrap items-center gap-0.5 rounded-full bg-[#181716] px-1.5 py-1.5 sm:gap-1 sm:px-2"
        >
          {NAV_LINKS.map((item) => (
            <a
              key={item.label}
              href={item.href}
              target="_blank"
              rel="noreferrer"
              className="rounded-full px-3 py-1.5 text-xs font-medium tracking-wide text-white transition-colors hover:bg-white hover:text-[#181716] sm:px-3.5 sm:text-sm"
            >
              {item.label}
            </a>
          ))}
        </nav>
      </div>
    </header>
  );
}
