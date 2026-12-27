import { useEffect, useRef, useState } from "react";
import { getMenuImport, startMenuImport, type ImportStatus } from "./services/api";

type Props = { token: string; outletId: string; onDone: () => void };

/** CSV upload with a row-by-row report from the background job. */
export default function MenuImport({ token, outletId, onDone }: Props) {
  const [status, setStatus] = useState<ImportStatus | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  async function upload(file: File) {
    setBusy(true);
    setStatus(null);
    setMessage("Uploading...");

    try {
      const { jobId } = await startMenuImport(token, outletId, await file.text());

      for (let attempt = 0; attempt < 600 && mounted.current; attempt++) {
        const current = await getMenuImport(token, jobId);
        setStatus(current);
        setMessage(current.error ?? `${current.state}: ${current.progress}%`);
        if (current.state === "completed" || current.state === "failed") {
          onDone();
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, 1000));
      }
      setMessage("Still processing. Refresh the menu in a few minutes.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Import failed.");
    } finally {
      setBusy(false);
    }
  }

  const problems = status?.results.filter((row) => row.status !== "created") ?? [];

  return (
    <section className="panel" style={{ marginBottom: "16px" }}>
      <div className="panel-heading">
        <div>
          <h2>Import Menu (CSV)</h2>
          <p>Columns: name, category, price, stock, daily_limit, station</p>
        </div>
        <input
          type="file"
          accept=".csv,text/csv"
          aria-label="Menu CSV file"
          disabled={busy}
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) void upload(file);
          }}
        />
      </div>

      {message && <p role="status" style={{ padding: "0 20px" }}>{message}</p>}

      {status && status.results.length > 0 && (
        <div style={{ padding: "0 20px 12px", maxHeight: "220px", overflow: "auto" }}>
          <p>
            {status.results.length - problems.length} created, {problems.length} other rows
          </p>
          {problems.map((row) => (
            <div key={row.row}>
              Row {row.row} · {row.name || "(no name)"} · {row.status}: {row.message}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
