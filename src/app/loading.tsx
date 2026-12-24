import { Masthead } from "@/components/Masthead";

export default function Loading() {
  return (
    <>
      <Masthead />
      <main className="wrap skeleton">
        <p role="status">Loading papers</p>
        <i />
        <i />
        <i />
      </main>
    </>
  );
}
