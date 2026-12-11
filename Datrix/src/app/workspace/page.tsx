import React, { Suspense } from "react";
import { DatrixWorkspace } from "@/components/DatrixWorkspace";

export default function WorkspacePage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-white text-sm text-[#6B6B6B]">
          Loading Datrix Workspace...
        </div>
      }
    >
      <DatrixWorkspace />
    </Suspense>
  );
}
