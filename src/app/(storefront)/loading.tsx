export default function StorefrontLoading() {
  return (
    <div className="min-h-screen" aria-busy="true" aria-label="Loading shop">
      <header className="sticky top-0 z-40 border-b border-white/[0.06] bg-[#05070f]/80">
        <div className="mx-auto flex h-16 max-w-[1320px] items-center justify-between px-4 sm:px-6">
          <div className="flex items-center gap-2.5">
            <div className="skeleton h-8 w-8 rounded-[10px]" />
            <div className="space-y-1.5">
              <div className="skeleton h-2.5 w-24 rounded-full" />
              <div className="skeleton h-2 w-14 rounded-full" />
            </div>
          </div>
          <div className="flex items-center gap-2">
            <div className="skeleton hidden h-9 w-32 rounded-full sm:block" />
            <div className="skeleton h-9 w-28 rounded-xl" />
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-[1320px] px-4 pb-8 pt-4 sm:px-6">
        <section className="relative overflow-hidden px-1 py-8 sm:px-4 sm:py-12 lg:px-6">
          <div className="grid gap-10 lg:grid-cols-[1.05fr_0.95fr] lg:items-center">
            <div>
              <div className="flex gap-2">
                <div className="skeleton h-7 w-32 rounded-full" />
                <div className="skeleton h-7 w-52 rounded-full" />
              </div>
              <div className="skeleton mt-7 h-16 w-[72%] rounded-2xl" />
              <div className="skeleton mt-3 h-16 w-[52%] rounded-2xl" />
              <div className="skeleton mt-6 h-4 w-full max-w-[480px] rounded-full" />
              <div className="skeleton mt-2 h-4 w-[76%] max-w-[400px] rounded-full" />
              <div className="skeleton mt-8 h-14 w-full max-w-[560px] rounded-2xl" />
              <div className="mt-8 flex gap-9">
                <div className="space-y-2">
                  <div className="skeleton h-2.5 w-20 rounded-full" />
                  <div className="skeleton h-5 w-16 rounded-full" />
                </div>
                <div className="space-y-2">
                  <div className="skeleton h-2.5 w-20 rounded-full" />
                  <div className="skeleton h-5 w-10 rounded-full" />
                </div>
                <div className="space-y-2">
                  <div className="skeleton h-2.5 w-24 rounded-full" />
                  <div className="skeleton h-5 w-16 rounded-full" />
                </div>
              </div>
            </div>
            <div className="hidden h-[420px] items-center justify-center lg:flex">
              <div className="relative flex h-[300px] w-[300px] items-center justify-center rounded-full border border-gold/15">
                <div className="skeleton h-[260px] w-[200px] rounded-[22px]" />
              </div>
            </div>
          </div>
        </section>

        <div className="mt-10 flex flex-wrap items-end justify-between gap-3 border-t border-white/[0.07] pt-10">
          <div className="space-y-3">
            <div className="skeleton h-2.5 w-24 rounded-full" />
            <div className="skeleton h-9 w-64 rounded-xl" />
            <div className="skeleton h-3.5 w-80 max-w-full rounded-full" />
          </div>
          <div className="skeleton h-7 w-24 rounded-full" />
        </div>

        <div className="glass-bar mt-5 rounded-2xl p-3">
          <div className="flex flex-wrap gap-2">
            <div className="skeleton h-10 min-w-[190px] flex-1 rounded-xl" />
            <div className="skeleton h-10 w-[136px] rounded-xl" />
            <div className="skeleton h-10 w-[156px] rounded-xl" />
          </div>
          <div className="mt-3 flex gap-1.5 border-t border-white/[0.06] pt-3">
            {Array.from({ length: 5 }, (_, index) => (
              <div
                key={index}
                className="skeleton h-9 w-28 shrink-0 rounded-full"
              />
            ))}
          </div>
        </div>

        <div className="mt-5 columns-1 gap-4 sm:columns-2 lg:columns-3 xl:columns-4">
          {[244, 304, 218, 268, 332, 232, 286, 224].map((mediaHeight, index) => (
            <div key={index} className="mb-7 break-inside-avoid">
              <div
                className="skeleton w-full rounded-[20px]"
                style={{ height: `${mediaHeight}px` }}
              />
              <div className="space-y-2 px-1 pt-3">
                <div className="skeleton h-3.5 w-3/4 rounded-full" />
                <div className="skeleton h-2.5 w-1/2 rounded-full" />
                <div className="skeleton h-4 w-16 rounded-full" />
              </div>
            </div>
          ))}
        </div>
      </main>
    </div>
  );
}
