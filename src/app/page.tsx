import { RedditPulseClient } from "@/components/RedditPulseClient";

export default function Home() {
  return (
    <main className="relative flex flex-1 flex-col overflow-x-hidden">
      <RedditPulseClient />
    </main>
  );
}
