import React from "react";
import {
  Upload, FileText, AlertTriangle, Printer,
  RotateCcw, CheckCircle, XCircle, Loader2,
  Download, Files, X, Zap
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Label } from "@/components/ui/label";
import { GhsLabel } from "@/components/ghs-label";
import { TransportLabel, type TransportData } from "@/components/transport-label";
import { DocumentView } from "@/components/document-view";
import { PaymentModal } from "@/components/payment-modal";
import { toast } from "@/hooks/use-toast";
import { GhsData } from "@/types";

type Mode = "ghs" | "transport" | "dgd" | "sds-convert" | "un383";

// 서버 multer 상한(upload.array("files", 10))과 짝, 넘기면 multer 가
// LIMIT_UNEXPECTED_FILE 로 요청 전체를 거부하므로 선택 단계에서 자른다.
const MAX_FILES = 10;

type BatchResultItem = {
  filename: string;
  status: "success" | "error";
  data?: GhsData;
  error?: string | null;
};

type ProcessingStatus = "idle" | "processing" | "done";

// txid-auth.js global
declare global {
  interface Window {
    txidAuth?: {
      getUser: () => { pubkey: string; displayName?: string } | null;
      onAuthChange: (cb: (user: { pubkey: string } | null) => void) => void;
      openLogin: () => void;
    };
  }
}

export default function Home() {
  const [mode, setMode] = React.useState<Mode>("ghs");
  const [files, setFiles] = React.useState<File[]>([]);
  const [language, setLanguageState] = React.useState<string>(() => {
    try { return localStorage.getItem("ghs-lang") || "en"; } catch { return "en"; }
  });
  const setLanguage = (lang: string) => {
    setLanguageState(lang);
    try { localStorage.setItem("ghs-lang", lang); } catch {}
  };
  const [processingStatus, setProcessingStatus] = React.useState<ProcessingStatus>("idle");
  const [results, setResults] = React.useState<BatchResultItem[]>([]);
  const [apiError, setApiError] = React.useState<string | null>(null);
  const [isGeneratingPdf, setIsGeneratingPdf] = React.useState(false);
  const [pdfError, setPdfError] = React.useState<string | null>(null);
  const [userPubkey, setUserPubkey] = React.useState<string | null>(null);
  const [needsPayment, setNeedsPayment] = React.useState(false);
  // 402 때 모자란 파일 수(올린 수 − 남은 무료분 − 크레딧). 결제창은 이만큼만 사게 한다.
  const [shortfall, setShortfall] = React.useState<number | null>(null);
  React.useEffect(() => { setShortfall(null); }, [files]);
  const [userInfo, setUserInfo] = React.useState<{
    totalUsed: number; credits: number; plan: string;
    planExpiresAt: number; freeRemaining: number;
  } | null>(null);
  const [history, setHistory] = React.useState<Array<{
    id: number; mode: string; filename: string; created_at: number;
  }>>([]);
  const fileInputRef = React.useRef<HTMLInputElement>(null);
  const labelContainerRef = React.useRef<HTMLDivElement>(null);

  // Listen for auth state changes from txid-auth.js
  // 인증은 함대 공용 세션 쿠키(txid_session, HttpOnly)로만 한다. 예전에는 fetch 를 가로채 세션 토큰을
  // localStorage 에 복사해 X-Auth-Token 으로 보냈다. HttpOnly 로 지키는 토큰을 JS 가 읽는 곳에 한 벌 더
  // 두는 일이라 걷었다. 이미 저장된 사본도 지운다.
  React.useEffect(() => {
    try { localStorage.removeItem("ghs-auth-token"); } catch {}

    const check = () => {
      const user = window.txidAuth?.getUser?.();
      setUserPubkey(user?.pubkey || null);
    };
    check();
    const interval = setInterval(check, 1000);
    const timeout = setTimeout(() => clearInterval(interval), 10000);
    try {
      window.txidAuth?.onAuthChange?.((u) => {
        setUserPubkey(u?.pubkey || null);
      });
    } catch {}
    return () => { clearInterval(interval); clearTimeout(timeout); };
  }, []);

  // Fetch user info when pubkey changes
  const fetchUserInfo = React.useCallback(async () => {
    if (!userPubkey) { setUserInfo(null); setHistory([]); return; }
    try {
      const [userRes, histRes] = await Promise.all([
        fetch(`/api/user/${userPubkey}`, { credentials: "include" }),
        fetch(`/api/history/${userPubkey}`, { credentials: "include" }),
      ]);
      if (userRes.ok) setUserInfo(await userRes.json());
      if (histRes.ok) setHistory(await histRes.json());
    } catch {}
  }, [userPubkey]);

  React.useEffect(() => { fetchUserInfo(); }, [fetchUserInfo]);

  // 기록 삭제: 항목마다 확인을 한 번 거친다. 목록은 화면 폭에 따라 두 자리에 그려지므로 상태는 여기 둔다.
  const [confirmDeleteId, setConfirmDeleteId] = React.useState<number | null>(null);
  const [historyError, setHistoryError] = React.useState<string | null>(null);
  const focusVisibleHistoryList = () => {
    const lists = Array.from(document.querySelectorAll<HTMLElement>("[data-history-list]"));
    lists.find((el) => el.offsetParent !== null)?.focus();
  };
  const deleteHistoryItem = async (id: number) => {
    if (!userPubkey) return;
    setHistoryError(null);
    try {
      const res = await fetch(`/api/history/${userPubkey}/${id}`, { method: "DELETE", credentials: "include" });
      if (!res.ok) throw new Error(String(res.status));
      setHistory((h) => h.filter((x) => x.id !== id));
      setConfirmDeleteId(null);
      setTimeout(focusVisibleHistoryList, 0);
    } catch {
      setHistoryError("Couldn't delete this entry. Try again.");
    }
  };

  const loadHistoryItem = async (id: number) => {
    if (!userPubkey) return;
    try {
      const res = await fetch(`/api/history/${userPubkey}/${id}`);
      if (!res.ok) return;
      const item = await res.json();
      setMode(item.mode);
      setResults([{ filename: item.filename, status: "success", data: item.data, error: null }]);
      setProcessingStatus("done");
    } catch {}
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    const all = Array.from(e.dataTransfer.files);
    const droppedFiles = all.filter((f) => f.type === "application/pdf");
    if (droppedFiles.length < all.length) toast({ title: "PDF files only", description: `${all.length - droppedFiles.length} non-PDF file(s) were skipped.` });
    if (droppedFiles.length > 0) addFiles(droppedFiles);
  };

  const addFiles = (incoming: File[]) => {
    const existing = new Set(files.map((f) => f.name));
    const newOnes = incoming.filter((f) => !existing.has(f.name));
    if (newOnes.length < incoming.length) {
      toast({ title: "Already added", description: `${incoming.length - newOnes.length} file(s) with the same name were skipped.` });
    }
    const merged = [...files, ...newOnes];
    if (merged.length > MAX_FILES) {
      toast({
        title: `Up to ${MAX_FILES} files per batch`,
        description: `Only the first ${MAX_FILES} files were kept.`,
      });
    }
    setFiles(merged.slice(0, MAX_FILES));
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const all = Array.from(e.target.files ?? []);
    const selected = all.filter((f) => f.type === "application/pdf");
    if (selected.length < all.length) toast({ title: "PDF files only", description: `${all.length - selected.length} non-PDF file(s) were skipped.` });
    if (selected.length > 0) addFiles(selected);
    // Reset input so same file can be re-selected
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const removeFile = (index: number) => {
    setFiles((prev) => prev.filter((_, i) => i !== index));
  };

  // txid-auth.js is a separate <script> in index.html; when it fails to load
  // there is no header login button either, so say so instead of doing nothing.
  const requestLogin = (reason?: string) => {
    if (!window.txidAuth?.openLogin) {
      setApiError("Login widget failed to load. Reload the page.");
      return;
    }
    if (reason) setApiError(reason);
    window.txidAuth.openLogin();
  };

  const handleGenerate = async () => {
    if (files.length === 0) return;
    if (!userPubkey) {
      requestLogin("Log in with a Lightning wallet first (top right).");
      return;
    }
    setProcessingStatus("processing");
    setApiError(null);
    setResults([]);
    setNeedsPayment(false);

    const formData = new FormData();
    for (const file of files) {
      formData.append("files", file);
    }
    formData.append("language", language);

    try {
      const endpointMap: Record<Mode, string> = {
        ghs: "/api/ghs/extract-batch",
        transport: "/api/transport/extract-batch",
        dgd: "/api/dgd/extract-batch",
        "sds-convert": "/api/sds/convert-batch",
        un383: "/api/un383/extract-batch",
      };
      const endpoint = endpointMap[mode];
      const response = await fetch(endpoint, {
        method: "POST",
        // 로그인 상태라고 믿고 보낸다는 표시, 서버 세션이 만료됐으면 익명 무료분으로 처리하지 않고 401 을 준다.
        headers: userPubkey ? { "X-Ghs-Expect-Session": "1" } : undefined,
        body: formData,
      });

      if (response.status === 401) {
        requestLogin("Session expired. Log in again.");
        setProcessingStatus("idle");
        return;
      }

      if (response.status === 402) {
        const err = await response.json().catch(() => ({})) as { needsLogin?: boolean; message?: string; credits?: number; freeRemaining?: number };
        if (err.needsLogin) {
          // SDK 는 로그인 상태인데 서버 세션만 만료된 경우에도 needsLogin 이 온다. 결제창이 아니라 로그인 창.
          requestLogin(userPubkey ? "Session expired. Log in again." : "Free trial used up. Log in and buy credits.");
        } else {
          // 무료분이나 크레딧이 남았는데 파일 수가 더 많은 경우는 서버가 그 사실을 문구로 준다.
          const have = (err.credits || 0) + (err.freeRemaining || 0);
          setApiError(have > 0 && err.message ? err.message : "Free trial used up. Buy credits to continue.");
          setShortfall(Math.max(1, files.length - have));
          setNeedsPayment(true);
        }
        setProcessingStatus("idle");
        return;
      }

      if (!response.ok) {
        const err = await response.json().catch(() => ({ error: "Unknown error" }));
        setApiError((err as { error?: string }).error ?? "Server error");
        setProcessingStatus("idle");
        return;
      }

      const data = (await response.json()) as BatchResultItem[];
      setResults(data);
      setProcessingStatus("done");
      // 크레딧·사용 수·기록은 추출로 바뀐다. 새로고침 없이 다시 읽는다.
      fetchUserInfo();
    } catch (err) {
      setApiError("Network error. Check your connection and retry.");
      setProcessingStatus("idle");
    }
  };

  const handleReset = () => {
    setFiles([]);
    setResults([]);
    setApiError(null);
    setProcessingStatus("idle");
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const handlePrint = () => {
    // A4 보다 긴 라벨은 인쇄에서 여러 쪽으로 쪼개진다. PDF 내려받기·/print 와 같이 한 장에 들어가게 줄였다가 되돌린다.
    const A4_RATIO = 1123 / 794;
    const labels = Array.from(labelContainerRef.current?.querySelectorAll<HTMLElement>(
      '[data-testid="ghs-label-container"], [data-testid="transport-label-container"]') ?? []);
    const shrunk: HTMLElement[] = [];
    for (const el of labels) {
      const ratio = el.offsetWidth > 0 ? el.scrollHeight / el.offsetWidth : 0;
      if (ratio > A4_RATIO) { el.style.zoom = String(A4_RATIO / ratio); shrunk.push(el); }
    }
    const restore = () => { for (const el of shrunk) el.style.zoom = ""; window.removeEventListener("afterprint", restore); };
    window.addEventListener("afterprint", restore);
    window.print();
  };

  const handleDownloadPdf = async () => {
    const successResults = results.filter((r) => r.status === "success" && r.data);
    if (successResults.length === 0) return;

    setIsGeneratingPdf(true);
    setPdfError(null);
    try {
      const { default: jsPDF } = await import("jspdf");
      const { toJpeg } = await import("html-to-image");

      const wrapperDivs = labelContainerRef.current?.querySelectorAll<HTMLElement>("[data-label-index]");
      if (!wrapperDivs || wrapperDivs.length === 0) {
        setIsGeneratingPdf(false);
        return;
      }
      // Capture just the inner label element (not the gray wrapper background)
      const labelDivs = Array.from(wrapperDivs).map(
        (w) => w.querySelector<HTMLElement>('[data-testid="ghs-label-container"], [data-testid="transport-label-container"]') ?? w
      );

      const pdf = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
      const pageW = pdf.internal.pageSize.getWidth();
      const pageH = pdf.internal.pageSize.getHeight();
      const margin = 5; // 5mm margin on each side

      for (let i = 0; i < labelDivs.length; i++) {
        const el = labelDivs[i];
        const captureOpts = {
          quality: 0.97,
          backgroundColor: "#ffffff",
          pixelRatio: 2,
          skipFonts: true,
          preferredFontFormat: "woff2" as const,
        };
        // Render twice: first pass warms up, second pass captures cleanly
        await toJpeg(el, captureOpts);
        const imgData = await toJpeg(el, captureOpts);

        // Label is designed at A4 ratio, fill page with minimal margin
        const maxW = pageW - margin * 2;
        const maxH = pageH - margin * 2;

        const rect = el.getBoundingClientRect();
        const imgRatio = rect.width / rect.height;

        let drawW = maxW;
        let drawH = drawW / imgRatio;
        if (drawH > maxH) {
          drawH = maxH;
          drawW = drawH * imgRatio;
        }
        const x = (pageW - drawW) / 2;
        const y = margin;

        if (i > 0) pdf.addPage();
        pdf.addImage(imgData, "JPEG", x, y, drawW, drawH);
      }

      const successFilenames = results
        .filter((r) => r.status === "success" && r.data)
        .map((r) => r.filename.replace(/\.pdf$/i, ""));

      const suffixMap: Record<string, string> = { ghs: "ghslabel", transport: "trslabel", dgd: "dgd", "sds-convert": "sds", un383: "un383" };
      const suffix = suffixMap[mode] || "label";
      let pdfFilename: string;
      if (successFilenames.length === 1) {
        pdfFilename = `${successFilenames[0]}_${suffix}.pdf`;
      } else {
        const dateStr = new Date().toISOString().slice(0, 10);
        const prefixMap: Record<string, string> = { ghs: "GHS_Labels", transport: "Transport_Labels", dgd: "IATA_DGD", "sds-convert": "SDS_Converted", un383: "UN383_Summary" };
        const prefix = prefixMap[mode] || "Labels";
        pdfFilename = `${prefix}_${successFilenames.length}files_${suffix}_${dateStr}.pdf`;
      }
      pdf.save(pdfFilename);
    } catch (err) {
      console.error("PDF generation failed:", err);
      setPdfError("Could not generate the PDF. Try again.");
    } finally {
      setIsGeneratingPdf(false);
    }
  };

  const successCount = results.filter((r) => r.status === "success").length;
  const errorCount = results.filter((r) => r.status === "error").length;

  // 오른쪽 열(xl)과 그보다 좁은 화면의 가운데 열 아래, 두 자리에서 쓴다.
  const historyList = userPubkey && history.length > 0 ? (
                  <div className="space-y-2">
                    <p className="font-semibold text-sm">Recent Labels</p>
                    {historyError && <p role="alert" className="text-xs text-destructive">{historyError}</p>}
                    <div data-history-list tabIndex={-1} aria-label="Recent Labels" className="rounded-lg border bg-card max-h-64 overflow-y-auto focus:outline-none">
                      {history.slice(0, 20).map((item) => (
                        <div key={item.id} className="flex items-stretch border-b last:border-b-0">
                        {confirmDeleteId === item.id ? (
                          <div className="flex-1 flex items-center justify-between gap-2 px-3 py-2 text-xs">
                            <span className="truncate">Delete “{item.filename}”?</span>
                            <span className="flex-shrink-0 flex gap-1">
                              <button
                                type="button"
                                autoFocus
                                onClick={() => deleteHistoryItem(item.id)}
                                className="px-2 py-1 rounded bg-destructive text-destructive-foreground hover:opacity-90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1"
                              >Delete</button>
                              <button
                                type="button"
                                onClick={() => { setConfirmDeleteId(null); setHistoryError(null); }}
                                className="px-2 py-1 rounded border hover:bg-muted/50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1"
                              >Cancel</button>
                            </span>
                          </div>
                        ) : (<>
                        <button
                          type="button"
                          onClick={() => loadHistoryItem(item.id)}
                          className="flex-1 min-w-0 text-left px-3 py-2 text-xs hover:bg-muted/50 transition-colors"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate font-medium">{item.filename}</span>
                            <span className={`flex-shrink-0 text-[10px] px-1.5 py-0.5 rounded ${{
                              ghs: "bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-300",
                              transport: "bg-blue-100 text-blue-700 dark:bg-blue-950 dark:text-blue-300",
                              dgd: "bg-orange-100 text-orange-700 dark:bg-orange-950 dark:text-orange-300",
                              "sds-convert": "bg-green-100 text-green-700 dark:bg-green-950 dark:text-green-300",
                              un383: "bg-purple-100 text-purple-700 dark:bg-purple-950 dark:text-purple-300",
                            }[item.mode] || "bg-gray-100 text-gray-700"}`}>
                              {{ ghs:"GHS", transport:"TR", dgd:"DGD", "sds-convert":"SDS", un383:"38.3" }[item.mode] || item.mode}
                            </span>
                          </div>
                          <p className="text-[10px] text-muted-foreground mt-0.5">
                            {new Date(item.created_at * 1000).toLocaleDateString()}
                          </p>
                        </button>
                        <button
                          type="button"
                          aria-label={`Delete ${item.filename}`}
                          title="Delete"
                          onClick={() => { setHistoryError(null); setConfirmDeleteId(item.id); }}
                          className="flex-shrink-0 w-8 flex items-center justify-center text-muted-foreground hover:text-destructive hover:bg-muted/50 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2"
                        >
                          <X className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                        </>)}
                        </div>
                      ))}
                    </div>
                  </div>
  ) : null;

  return (
    <div className="min-h-[100dvh] w-full bg-background grid grid-rows-[1fr_auto]">
      {/* Header is in index.html (static, for txid-auth mount timing) */}

      <main className="container mx-auto px-4 py-8 w-full min-w-0">
        {processingStatus !== "done" ? (
          /* Upload Section, 2-column layout */
          <div className="max-w-5xl mx-auto">
            <div className="xl:grid xl:grid-cols-[300px_1fr_260px] lg:grid lg:grid-cols-[280px_1fr] lg:gap-6">

              {/* Left: Info Panel */}
              <aside aria-label="How it works" className="space-y-5 mb-8 lg:mb-0 lg:sticky lg:top-8 lg:self-start print:hidden">

                {/* Notice */}
                <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-3 text-xs text-muted-foreground leading-relaxed">
                  <p className="font-semibold text-emerald-700 dark:text-emerald-400 mb-1">Free Trial</p>
                  <p>First 3 extractions are free after a Lightning wallet sign-in. Then pay per use over Lightning, no subscription.</p>
                </div>

                {/* How it works */}
                <div className="space-y-3">
                  <p className="font-semibold text-sm">How it works</p>
                  <div className="space-y-2">
                    <div className="flex gap-3 items-start">
                      <span className="flex-shrink-0 w-6 h-6 rounded-full bg-primary/10 text-primary text-xs font-bold flex items-center justify-center">1</span>
                      <p className="text-sm text-muted-foreground">Upload one or more MSDS PDF files</p>
                    </div>
                    <div className="flex gap-3 items-start">
                      <span className="flex-shrink-0 w-6 h-6 rounded-full bg-primary/10 text-primary text-xs font-bold flex items-center justify-center">2</span>
                      <p className="text-sm text-muted-foreground">AI extracts hazard data, pictograms, and statements</p>
                    </div>
                    <div className="flex gap-3 items-start">
                      <span className="flex-shrink-0 w-6 h-6 rounded-full bg-primary/10 text-primary text-xs font-bold flex items-center justify-center">3</span>
                      <p className="text-sm text-muted-foreground">Download print-ready GHS labels as PDF</p>
                    </div>
                  </div>
                </div>

                {/* Pricing */}
                <div className="space-y-2">
                  <p className="font-semibold text-sm">Pricing</p>
                  <div className="rounded-lg border bg-card p-3 space-y-1.5 text-xs">
                    <div className="flex justify-between"><span className="text-muted-foreground">Free trial</span><span className="font-semibold text-emerald-700 dark:text-emerald-400">3 extractions</span></div>
                    <div className="border-t my-1"></div>
                    <div className="flex justify-between"><span className="text-muted-foreground">Per use</span><span className="font-medium">100 sats</span></div>
                    <div className="flex justify-between"><span className="text-muted-foreground">50 extractions</span><span className="font-medium">3,000 sats</span></div>
                    <div className="flex justify-between"><span className="text-muted-foreground">200 extractions</span><span className="font-medium text-primary">9,900 sats</span></div>
                    <div className="flex justify-between"><span className="text-muted-foreground">2,400 extractions</span><span className="font-medium">79,000 sats</span></div>
                  </div>
                  <p className="text-[10px] text-muted-foreground">Pay with Bitcoin Lightning. Credits never expire.</p>
                </div>

                {!userPubkey && (
                  <div className="text-xs text-muted-foreground space-y-1 xl:hidden">
                    <p>Sign in with a Lightning wallet to track usage and buy credits.</p>
                  </div>
                )}
              </aside>

              {/* Center: Upload area */}
              <div className="space-y-6">

            {/* Mode Tabs */}
            <div className="flex flex-wrap rounded-lg border bg-muted/30 p-1 gap-0.5">
              {([
                ["ghs", "GHS Label", "Generate GHS hazard labels from MSDS"],
                ["transport", "Transport", "Generate UN dangerous goods transport labels"],
                ["dgd", "IATA DGD", "Shipper's Declaration for Dangerous Goods"],
                ["sds-convert", "SDS Convert", "Convert old MSDS to 16-section GHS format"],
                ["un383", "UN38.3", "Battery transport test summary document"],
              ] as [Mode, string, string][]).map(([m, label, tooltip]) => (
                <button
                  key={m}
                  onClick={() => { setMode(m); setResults([]); setProcessingStatus("idle"); setApiError(null); }}
                  title={tooltip}
                  aria-pressed={mode === m}
                  className={`flex-1 py-2 px-3 rounded-md text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap ${mode === m ? "bg-card shadow-sm text-primary" : "text-muted-foreground hover:text-foreground"}`}
                >
                  {label}
                </button>
              ))}
            </div>

            <Card className="border shadow-sm">
              <CardHeader>
                <CardTitle className="text-lg">
                  File Upload
                </CardTitle>
                <CardDescription>
                  {{
                    ghs: "MSDS/SDS PDFs, up to 10 files.",
                    transport: "MSDS/SDS PDFs, up to 10 files.",
                    dgd: "MSDS/SDS PDFs for the DGD, up to 10 files.",
                    "sds-convert": "Old-format MSDS PDFs, up to 10 files.",
                    un383: "Battery test reports or MSDS PDFs, up to 10 files.",
                  }[mode]}
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-6">
                {/* Drop Zone */}
                <div
                  className={`border-2 border-dashed rounded-lg py-8 px-6 text-center transition-colors cursor-pointer ${
                    files.length > 0
                      ? "border-primary bg-primary/5"
                      : "border-muted-foreground/25 hover:border-primary/50 hover:bg-muted/50"
                  }`}
                  onDragOver={handleDragOver}
                  onDrop={handleDrop}
                  onClick={() => fileInputRef.current?.click()}
                  role="button"
                  tabIndex={0}
                  aria-label="Upload PDF files"
                  onKeyDown={(e) => {
                    if (e.target !== e.currentTarget) return;
                    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); fileInputRef.current?.click(); }
                  }}
                  data-testid="upload-zone"
                >
                  <input
                    type="file"
                    ref={fileInputRef}
                    className="hidden"
                    accept=".pdf"
                    multiple
                    onChange={handleFileChange}
                    data-testid="input-file"
                  />
                  <div className="flex flex-col items-center gap-3">
                    <Files className="h-10 w-10 text-muted-foreground" />
                    <div className="space-y-1">
                      <p className="font-medium text-sm">
                        {false
                          ? "클릭하거나 파일을 드래그하여 업로드"
                          : "Click to upload or drag and drop"}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {"Multiple PDF files supported"}
                      </p>
                    </div>
                  </div>
                </div>

                {/* File List */}
                {files.length > 0 && (
                  <div className="space-y-2" data-testid="file-list">
                    <div className="flex items-center justify-between">
                      <p className="text-sm font-medium text-muted-foreground">
                        {files.length}{" file(s) selected"}
                      </p>
                      <button
                        className="text-xs text-destructive hover:underline"
                        onClick={() => setFiles([])}
                        data-testid="button-clear-all"
                      >
                        {"Clear all"}
                      </button>
                    </div>
                    <div className="max-h-48 overflow-y-auto space-y-1 rounded-md border bg-muted/30 p-2">
                      {files.map((file, idx) => (
                        <div
                          key={`${file.name}-${idx}`}
                          className="flex items-center justify-between gap-2 text-sm px-2 py-1.5 rounded hover:bg-muted"
                          data-testid={`file-item-${idx}`}
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <FileText className="h-4 w-4 flex-shrink-0 text-primary" />
                            <span className="truncate font-medium">{file.name}</span>
                          </div>
                          <div className="flex items-center gap-2 flex-shrink-0">
                            <span className="text-xs text-muted-foreground">
                              {(file.size / 1024 / 1024).toFixed(1)}MB
                            </span>
                            <button
                              onClick={(e) => { e.stopPropagation(); removeFile(idx); }}
                              className="text-muted-foreground hover:text-destructive"
                              aria-label={`Remove ${file.name}`}
                              data-testid={`button-remove-file-${idx}`}
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Language Selection */}
                <div className="space-y-3">
                  {/* ⚠ Label 이 있어도 htmlFor 로 select 와 묶이지 않으면 스크린리더가 이 컨트롤의
                      이름을 읽지 못한다(axe `select-name`, WCAG 4.1.2). 2026-08-30 a11y 전수에서
                      발견. 시각 변화는 없다. */}
                  <Label htmlFor="output-language" className="text-sm font-medium">
                    Output Language
                  </Label>
                  <select
                    id="output-language"
                    value={language}
                    onChange={(e) => setLanguage(e.target.value)}
                    className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background focus:outline-none focus:ring-2 focus:ring-ring"
                    data-testid="language-selector"
                  >
                    <option value="en">English</option>
                    <option value="ko">Korean (한국어)</option>
                    <option value="ja">Japanese (日本語)</option>
                    <option value="zh">Chinese Simplified (简体中文)</option>
                    <option value="de">German (Deutsch)</option>
                    <option value="fr">French (Français)</option>
                    <option value="es">Spanish (Español)</option>
                    <option value="pt">Portuguese (Português)</option>
                    <option value="th">Thai (ภาษาไทย)</option>
                    <option value="vi">Vietnamese (Tiếng Việt)</option>
                  </select>
                </div>

                {/* Generate Button */}
                <Button
                  className="w-full"
                  size="lg"
                  disabled={files.length === 0 || processingStatus === "processing"}
                  onClick={handleGenerate}
                  data-testid="button-generate"
                >
                  {processingStatus === "processing" ? (
                    <>
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                      {`Analyzing ${files.length} file(s)...`}
                    </>
                  ) : (
                    `${{ ghs: "Generate GHS Labels", transport: "Generate Transport Labels", dgd: "Generate DGD", "sds-convert": "Convert SDS", un383: "Generate UN38.3" }[mode]} (${files.length})`
                  )}
                </Button>

                {apiError && (
                  <div
                    className="p-4 rounded-md bg-destructive/10 text-destructive text-sm font-medium border border-destructive/20"
                    data-testid="error-message"
                  >
                    {apiError}
                    {needsPayment && userPubkey && (
                      <Button
                        size="sm"
                        className="mt-3 w-full"
                        onClick={() => setNeedsPayment(true)}
                      >
                        Purchase Credits
                      </Button>
                    )}
                  </div>
                )}

                {needsPayment && userPubkey && (
                  <PaymentModal
                    pubkey={userPubkey}
                    fileCount={shortfall ?? (files.length > 0 ? files.length : undefined)}
                    onClose={() => setNeedsPayment(false)}
                    onPaid={() => { setNeedsPayment(false); setApiError(null); fetchUserInfo(); }}
                  />
                )}
              </CardContent>
            </Card>

            {/* Inline account strip for lg (right panel hidden) */}
            {userPubkey && userInfo && (
              <div className="hidden lg:flex xl:hidden items-center justify-between rounded-lg border bg-card p-3 text-xs">
                <div className="flex items-center gap-4">
                  <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-semibold"><Zap className="size-3" aria-hidden="true" />{userPubkey.slice(0, 8)}...</span>
                  <span><strong>{userInfo.credits || userInfo.freeRemaining}</strong> {userInfo.credits > 0 ? "credits" : "free left"}</span>
                  <span><strong>{userInfo.totalUsed}</strong> used</span>
                </div>
                <Button size="sm" variant="outline" className="text-xs h-7" onClick={() => setNeedsPayment(true)}>
                  Buy Credits
                </Button>
              </div>
            )}

            {historyList && <div className="xl:hidden print:hidden">{historyList}</div>}

              </div>{/* end center column */}

              {/* Right column: Account & History (xl only, lg shows inline) */}
              <aside aria-label="Account and history" className="hidden xl:block space-y-4 lg:sticky lg:top-8 lg:self-start print:hidden">
                {userPubkey && userInfo ? (
                  <div className="rounded-lg border bg-card p-3 space-y-2.5 text-xs">
                    <div className="flex items-center justify-between">
                      <p className="text-emerald-700 dark:text-emerald-400 font-semibold">Account</p>
                      <p className="text-muted-foreground font-mono">{userPubkey.slice(0, 8)}...{userPubkey.slice(-4)}</p>
                    </div>
                    <div className="border-t"></div>
                    <div className="grid grid-cols-2 gap-2">
                      <div className="rounded-md bg-muted/50 p-2 text-center">
                        <p className="text-lg font-bold text-primary">{userInfo.credits || userInfo.freeRemaining}</p>
                        <p className="text-[10px] text-muted-foreground">{userInfo.credits > 0 ? "Credits" : "Free left"}</p>
                      </div>
                      <div className="rounded-md bg-muted/50 p-2 text-center">
                        <p className="text-lg font-bold">{userInfo.totalUsed}</p>
                        <p className="text-[10px] text-muted-foreground">Used</p>
                      </div>
                    </div>
                    {/* Credits never expire, so there is no "Expires" row,
                        say so instead, since a balance with no stated end date
                        otherwise reads as an oversight. */}
                    {userInfo.plan !== "free" && (
                      <div className="flex justify-between text-[11px]">
                        <span className="text-muted-foreground">Credits</span>
                        <span className="font-medium">No expiry</span>
                      </div>
                    )}
                    <Button size="sm" variant="outline" className="w-full text-xs h-7" onClick={() => setNeedsPayment(true)}>
                      Buy More Credits
                    </Button>
                  </div>
                ) : userPubkey ? (
                  <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-3 text-xs">
                    <p className="text-emerald-700 dark:text-emerald-400 font-medium">Logged in</p>
                    <p className="text-muted-foreground font-mono mt-0.5">{userPubkey.slice(0, 10)}...</p>
                  </div>
                ) : (
                  <div className="rounded-lg border bg-card p-4 text-center space-y-3">
                    <Zap className="mx-auto size-7 text-muted-foreground" aria-hidden="true" />
                    <p className="text-sm font-semibold">Lightning Login</p>
                    <p className="text-xs text-muted-foreground">Sign in with a Lightning wallet to track usage and buy credits.</p>
                    <Button size="sm" className="w-full" onClick={() => requestLogin()}>
                      Login
                    </Button>
                    <a
                      href="https://learn.txid.uk/en/articles/lightning-login/"
                      target="_blank"
                      rel="noopener"
                      className="block w-full text-xs px-3 py-1.5 rounded-md border border-border hover:border-primary hover:text-primary transition-colors"
                    >
                      What is Lightning login?
                    </a>
                    <p className="text-[10px] text-muted-foreground">
                      Try <a href="https://phoenix.acinq.co/" target="_blank" rel="noopener" className="underline text-primary">Phoenix</a> or <a href="https://www.walletofsatoshi.com/" target="_blank" rel="noopener" className="underline text-primary">Wallet of Satoshi</a>
                    </p>
                  </div>
                )}

                {historyList}
              </aside>

            </div>{/* end 3-col grid */}
          </div>
        ) : (
          /* Results Section */
          <div className="max-w-5xl mx-auto space-y-6">
            {/* Results Header */}
            <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
              <div className="space-y-1">
                <h2 className="text-xl font-bold tracking-tight">
                  {"Generated Labels"}
                </h2>
                <div className="flex gap-3 text-sm">
                  <span className="flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-medium">
                    <CheckCircle className="h-4 w-4" />
                    {`${successCount} succeeded`}
                  </span>
                  {errorCount > 0 && (
                    <span className="flex items-center gap-1 text-destructive font-medium">
                      <XCircle className="h-4 w-4" />
                      {`${errorCount} failed`}
                    </span>
                  )}
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" onClick={handleReset} data-testid="button-reset">
                  <RotateCcw className="mr-2 h-4 w-4" />
                  {"Start Over"}
                </Button>
                <Button variant="outline" onClick={handlePrint} data-testid="button-print">
                  <Printer className="mr-2 h-4 w-4" />
                  {"Print"}
                </Button>
                {successCount > 0 && (
                  <Button
                    onClick={handleDownloadPdf}
                    disabled={isGeneratingPdf}
                    data-testid="button-download-pdf"
                  >
                    {isGeneratingPdf ? (
                      <>
                        <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                        {"Generating PDF..."}
                      </>
                    ) : (
                      <>
                        <Download className="mr-2 h-4 w-4" />
                        {`Download PDF (${successCount})`}
                      </>
                    )}
                  </Button>
                )}
              </div>
            </div>

            {pdfError && (
              <p role="alert" className="text-sm text-destructive print:hidden" data-testid="pdf-error">{pdfError}</p>
            )}

            {/* Per-file status summary */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 print:hidden" data-testid="results-summary">
              {results.map((result, idx) => (
                <div
                  key={idx}
                  className={`flex items-center gap-2 px-3 py-2 rounded-md border text-sm ${
                    result.status === "success"
                      ? "bg-emerald-50 border-emerald-200 dark:bg-emerald-950 dark:border-emerald-800"
                      : "bg-destructive/5 border-destructive/20"
                  }`}
                  data-testid={`result-status-${idx}`}
                >
                  {result.status === "success" ? (
                    <CheckCircle className="h-4 w-4 text-emerald-700 dark:text-emerald-400 flex-shrink-0" />
                  ) : (
                    <XCircle className="h-4 w-4 text-destructive flex-shrink-0" />
                  )}
                  <div className="min-w-0">
                    <p className="font-medium truncate">{result.filename}</p>
                    {result.status === "success" && result.data && (
                      <p className="text-xs text-muted-foreground truncate">{result.data.productName}</p>
                    )}
                    {result.status === "error" && (
                      <p className="text-xs text-destructive">{result.error}</p>
                    )}
                  </div>
                </div>
              ))}
            </div>

            {/* GHS Labels */}
            <div ref={labelContainerRef} className="space-y-10">
              {results
                .filter((r) => r.status === "success" && r.data)
                .map((result, idx) => (
                  <div key={idx} className={`space-y-2${idx > 0 ? " print:break-before-page" : ""}`}>
                    <p className="text-xs text-muted-foreground font-mono print:hidden">
                      {result.filename}
                    </p>
                    <div
                      className="flex justify-center bg-muted/30 p-8 rounded-xl border print:p-0 print:border-none print:bg-transparent overflow-x-auto"
                      data-label-index={idx}
                    >
                      {mode === "ghs" ? (
                        <GhsLabel data={result.data!} />
                      ) : mode === "transport" ? (
                        <TransportLabel data={result.data! as unknown as TransportData} />
                      ) : (
                        <DocumentView title={result.filename} data={result.data! as unknown as Record<string, unknown>} mode={mode} />
                      )}
                    </div>
                  </div>
                ))}
            </div>
          </div>
        )}
      </main>

      <footer className="print:hidden border-t py-4">
        <div className="max-w-6xl mx-auto px-4 flex flex-wrap items-center justify-between gap-3 text-xs text-muted-foreground">
          <span>&copy; {new Date().getFullYear()} GHS Label Maker</span>
          {/* 방침 10절의 약속: 중요한 변경은 홈에 30일 이상 알린다. 기한이 지나면 스스로 사라진다. */}
          {Date.now() < Date.UTC(2026, 11, 15) && (
            <a href="/privacy" className="w-full sm:w-auto text-primary hover:underline">
              Privacy Policy updated November 14, 2026 (data retention, AI processing, history deletion)
            </a>
          )}
          <nav className="flex flex-wrap gap-4">
            <a href="/terms" className="hover:text-primary transition-colors">Terms of Service</a>
            <a href="/privacy" className="hover:text-primary transition-colors">Privacy Policy</a>
            <a href="https://api.txid.uk/tip?src=ghs&lang=en" rel="noopener" className="hover:text-primary transition-colors">Send a tip</a>
            <a href="mailto:admin@txid.uk" className="hover:text-primary transition-colors">Contact</a>
          </nav>
        </div>
      </footer>
    </div>
  );
}
