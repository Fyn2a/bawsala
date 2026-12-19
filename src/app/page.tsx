export default function HomePage() {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col justify-center gap-4 px-6 py-16">
      <h1 className="text-4xl font-semibold tracking-tight">Bawsala Bio</h1>
      <p className="text-lg leading-relaxed">
        An AI-curated life-science intelligence radar for Saudi Arabia and MENA.
      </p>
      <p className="text-sm opacity-70">
        The Daily Radar and KSA Research Tracker are in development.{" "}
        <a className="underline underline-offset-4" href="/api/health">
          Check system status
        </a>
      </p>
    </main>
  );
}
