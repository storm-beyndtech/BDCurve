import { useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, Loader2, Send } from "lucide-react";
import { toast } from "sonner";
import { apiGet, apiPost } from "@/lib/api";
import { Card } from "@/components/ui/card";

type ProviderRow = { name: string; configured: boolean; from?: string | null; lastSuccessAt?: string; lastFailureAt?: string; lastError?: string };
type Status = { configured: boolean; provider: string; from: string; adminRecipients: number; order?: string[]; lastUsed?: string | null; providers?: ProviderRow[]; lastFailure?: { subject?: string; error?: string; createdAt?: string } | null };
const LABEL: Record<string, string> = { resend: "Resend", smtp: "Custom SMTP", gmail: "Gmail (fallback)" };
const when = (iso?: string) => (iso ? new Date(iso).toLocaleString() : "");

/** Shows whether email delivery is configured and lets the admin send a test email to themselves. */
export function EmailHealthCard() {
	const [status, setStatus] = useState<Status | null>(null);
	const [sending, setSending] = useState(false);

	const load = () => apiGet<Status>("/api/admin/email/status").then(setStatus).catch(() => setStatus(null));
	useEffect(() => {
		void load();
	}, []);

	const sendTest = async () => {
		setSending(true);
		try {
			const res = await apiPost<{ to: string; provider: string }>("/api/admin/email/test", {});
			toast.success(`Test email sent to ${res.to} via ${res.provider}`);
		} catch (error: any) {
			toast.error(error?.message || "Test email failed");
		} finally {
			setSending(false);
			void load();
		}
	};

	const ok = status?.configured;
	return (
		<Card variant="elevated" padding="md" className="space-y-3">
			<div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
				<div className="flex min-w-0 items-start gap-2">
					{ok ? <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-green-600" /> : <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />}
					<div className="min-w-0">
						<p className="font-semibold">{status ? (ok ? `Email delivery: ${(status.order || [status.provider]).map((p) => LABEL[p] || p).join(" then ")}` : "Email delivery is not configured") : "Checking email delivery..."}</p>
						<p className="break-words text-sm text-muted-foreground">
							{status ? (ok ? `Admin alert recipients: ${status.adminRecipients}.${status.lastUsed ? ` Last sent via ${LABEL[status.lastUsed] || status.lastUsed}.` : ""} If email fails, registrations and transactions still go through.` : "Set GMAIL_USER and GMAIL_APP_PASSWORD (or SMTP_*/RESEND_API_KEY) on the server. Registrations and transactions still work without email.") : ""}
						</p>
					</div>
				</div>
				<button
					type="button"
					onClick={sendTest}
					disabled={sending || !ok}
					className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground disabled:opacity-50"
				>
					{sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} Send test email to me
				</button>
			</div>
			{status?.providers && (
				<ul className="grid gap-2 sm:grid-cols-3">
					{status.providers.map((p) => (
						<li key={p.name} className="min-w-0 rounded-lg border border-border p-2 text-xs">
							<p className="flex items-center gap-1.5 font-medium">
								{p.configured ? (p.lastFailureAt && (!p.lastSuccessAt || p.lastFailureAt > p.lastSuccessAt) ? <AlertTriangle className="h-3.5 w-3.5 text-amber-600" /> : <CheckCircle2 className="h-3.5 w-3.5 text-green-600" />) : <span className="h-3.5 w-3.5 rounded-full border border-border" />}
								{LABEL[p.name] || p.name}
								<span className="text-muted-foreground">{p.configured ? "" : "· not set"}</span>
							</p>
							{p.from && <p className="truncate text-muted-foreground">From {p.from}</p>}
							{p.lastSuccessAt && <p className="text-muted-foreground">Last sent {when(p.lastSuccessAt)}</p>}
							{p.lastError && <p className="break-words text-red-600">Last failure {when(p.lastFailureAt)}: {p.lastError}</p>}
						</li>
					))}
				</ul>
			)}
			{status?.lastFailure?.error && (
				<p className="flex items-start gap-1.5 break-words rounded-md border border-red-500/30 bg-red-500/5 p-2 text-xs text-red-600">
					<AlertTriangle aria-hidden className="mt-0.5 h-3.5 w-3.5 shrink-0" />
					<span className="min-w-0">Last failure{status.lastFailure.createdAt ? ` (${new Date(status.lastFailure.createdAt).toLocaleString()})` : ""}: {status.lastFailure.error}</span>
				</p>
			)}
		</Card>
	);
}
