import { useState } from "react";
import { CheckCircle2, Loader2, MailCheck, X } from "lucide-react";
import { toast } from "sonner";
import { apiPost } from "@/lib/api";
import { useAuth } from "@/components/providers/auth-provider";

/** Soft, dismissible prompt for accounts created while email was unavailable. Never blocks the dashboard. */
export function EmailVerifyBanner() {
	const { user, updateUser } = useAuth();
	const [open, setOpen] = useState(false);
	const [code, setCode] = useState("");
	const [busy, setBusy] = useState<"send" | "confirm" | null>(null);
	const [dismissed, setDismissed] = useState(() => typeof window !== "undefined" && sessionStorage.getItem("verify-banner-dismissed") === "1");

	if (!user || user.isVerified !== false || dismissed) return null;

	const send = async () => {
		setBusy("send");
		try {
			await apiPost("/api/auth/verify-email/resend", {});
			setOpen(true);
			toast.success(`Code sent to ${user.email}`);
		} catch (error: any) {
			toast.error(error?.message || "Email is temporarily unavailable. Try again later.");
		} finally {
			setBusy(null);
		}
	};
	const confirm = async () => {
		setBusy("confirm");
		try {
			const res = await apiPost<{ user: any }>("/api/auth/verify-email/confirm", { code: code.trim() });
			updateUser({ ...user, ...res.user, id: user.id, isVerified: true });
			toast.success("Email verified");
		} catch (error: any) {
			toast.error(error?.message || "Invalid or expired code");
		} finally {
			setBusy(null);
		}
	};

	return (
		<div className="mb-4 rounded-xl border border-blue-500/30 bg-blue-500/5 p-3 text-sm">
			<div className="flex items-start gap-2">
				<MailCheck aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-blue-600" />
				<p className="min-w-0 flex-1 break-words text-muted-foreground">
					<span className="font-medium text-foreground">Verify your email when convenient.</span> Your account works normally; verifying lets us send you status and security emails.
				</p>
				<button type="button" aria-label="Dismiss" className="shrink-0 rounded p-1 text-muted-foreground hover:text-foreground" onClick={() => { sessionStorage.setItem("verify-banner-dismissed", "1"); setDismissed(true); }}>
					<X className="h-4 w-4" />
				</button>
			</div>
			<div className="mt-2 flex flex-col gap-2 sm:flex-row sm:items-center">
				{open && (
					<input
						inputMode="numeric"
						autoComplete="one-time-code"
						value={code}
						onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
						placeholder="6-digit code"
						className="min-h-[44px] w-full rounded-lg border border-border bg-background px-3 text-base sm:w-40"
					/>
				)}
				{open && (
					<button type="button" disabled={code.length < 6 || busy !== null} onClick={confirm} className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground disabled:opacity-50">
						{busy === "confirm" ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />} Verify
					</button>
				)}
				<button type="button" disabled={busy !== null} onClick={send} className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg border border-border px-4 text-sm font-medium disabled:opacity-50">
					{busy === "send" ? <Loader2 className="h-4 w-4 animate-spin" /> : null} {open ? "Resend code" : "Send verification code"}
				</button>
			</div>
		</div>
	);
}
