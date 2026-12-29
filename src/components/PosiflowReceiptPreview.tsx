import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Loader2,
  Printer,
  RefreshCw,
  Settings,
  Zap,
} from 'lucide-react';
import type {
  InvoiceRecord,
  ManualBillRecord,
  ReceiptConnectionType,
  StoreSettings,
} from '../types/shopiq.ts';
import type { PosiflowPrinterController } from '../hooks/usePosiflowPrinter.ts';
import {
  buildInvoiceReceiptDocument,
  buildManualBillReceiptDocument,
  receiptRenderConfigFromSettings,
} from '../lib/receiptEscpos.ts';
import {
  buildPosiflowReceiptMarkup,
  POSIFLOW_RECEIPT_BASE_CSS,
} from '../lib/receiptHtml.ts';

interface PosiflowReceiptPreviewProps {
  invoice?: InvoiceRecord;
  manualBill?: ManualBillRecord;
  settings: StoreSettings;
  printer: PosiflowPrinterController;
  fallbackCashier?: string;
  onOpenPrinterSettings?: () => void;
}

type PrinterAction = 'print' | 'direct' | 'test';

interface Notice {
  kind: 'success' | 'info' | 'error';
  text: string;
}

function normalizeMode(raw: ReceiptConnectionType | undefined): ReceiptConnectionType {
  if (raw === 'usb' || raw === 'bluetooth') return raw;
  return 'system';
}

function modeText(mode: ReceiptConnectionType): string {
  if (mode === 'usb') return 'USB Direct';
  if (mode === 'bluetooth') return 'Bluetooth Direct';
  return 'System Print Driver';
}

export const PosiflowReceiptPreview: React.FC<PosiflowReceiptPreviewProps> = ({
  invoice,
  manualBill,
  settings,
  printer,
  fallbackCashier = '',
  onOpenPrinterSettings,
}) => {
  const [busyAction, setBusyAction] = useState<PrinterAction | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [retryAction, setRetryAction] = useState<PrinterAction | null>(null);

  const receiptDoc = useMemo(() => {
    if (manualBill) return buildManualBillReceiptDocument(manualBill, settings, fallbackCashier);
    if (invoice) return buildInvoiceReceiptDocument(invoice, settings, fallbackCashier);
    return null;
  }, [invoice, manualBill, settings, fallbackCashier]);
  const receiptConfig = useMemo(() => receiptRenderConfigFromSettings(settings), [settings]);
  const receiptMarkup = useMemo(
    () => (receiptDoc ? buildPosiflowReceiptMarkup(receiptDoc, receiptConfig) : ''),
    [receiptDoc, receiptConfig],
  );
  const receiptReady = receiptMarkup.length > 0;
  const billNo = manualBill?.billNo ?? invoice?.invoiceNo ?? '';
  const billId = manualBill?.id ?? invoice?.id ?? 0;
  const billCustomerName =
    manualBill?.customerName || invoice?.customerName || 'Walk-in Customer';
  const billTotal = Number(manualBill ? manualBill.total : invoice?.total) || 0;
  const billKindLabel = manualBill ? 'Saved manual bill' : 'Saved bill';

  useEffect(() => {
    setNotice(null);
    setRetryAction(null);
  }, [billId, billNo]);

  const configuredMode = normalizeMode(settings.receiptConnectionType);
  const connectedDirect =
    printer.status === 'connected' &&
    (printer.connectionType === 'usb' || printer.connectionType === 'bluetooth');
  const connectedDirectLabel =
    connectedDirect && printer.connectionType ? printer.connectionType.toUpperCase() : '';
  const directConfigured = configuredMode === 'usb' || configuredMode === 'bluetooth';
  const directCanAttempt = connectedDirect || directConfigured;
  const working = busyAction !== null || printer.printStatus === 'sending';
  const progress = printer.printProgress;

  const connectionStatus =
    printer.status === 'connecting'
      ? 'Connecting…'
      : connectedDirect
        ? `Connected directly (${connectedDirectLabel})`
        : configuredMode === 'system'
          ? 'System print driver selected (browser dialog)'
          : `Not connected (${configuredMode === 'usb' ? 'USB' : 'Bluetooth'} configured)`;

  const displayedNotice: Notice | null =
    notice ??
    (printer.error ? { kind: 'error', text: printer.error } : null);

  const runPrintBill = async () => {
    if (working) return;
    setNotice(null);
    setRetryAction(null);
    setBusyAction('print');
    try {
      const result = manualBill
        ? await printer.printManualBill(manualBill, settings, fallbackCashier)
        : await printer.printInvoice(invoice!, settings, fallbackCashier);
      setNotice(
        result.mode === 'system'
          ? {
              kind: 'success',
              text: 'Browser/Windows print dialog opened. Select POSIFLOW 58printer with 58mm paper and confirm in the dialog.',
            }
          : {
              kind: 'success',
              text: `Receipt sent directly via ${result.mode === 'usb' ? 'USB' : 'Bluetooth'} (${result.bytes} bytes) using the configured printer mode. The browser cannot verify physical printing; check the printed paper.`,
            },
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Could not open the print dialog.';
      setNotice({ kind: 'error', text: message });
      setRetryAction('print');
    } finally {
      setBusyAction(null);
    }
  };

  const runDirectThermalPrint = async () => {
    if (working) return;
    setNotice(null);
    setRetryAction(null);
    setBusyAction('direct');
    try {
      const result = manualBill
        ? await printer.printManualBillDirect(manualBill, settings, fallbackCashier, {
            autoConnect: true,
          })
        : await printer.printInvoiceDirect(invoice!, settings, fallbackCashier, {
            autoConnect: true,
          });
      setNotice({
        kind: 'success',
        text: `Receipt sent directly to POSIFLOW via ${
          result.mode === 'usb' ? 'USB' : 'Bluetooth'
        } (${result.bytes} bytes). The browser cannot verify physical printing; check the printed paper.`,
      });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Direct thermal printing failed. Please try again.';
      setNotice({ kind: 'error', text: message });
      setRetryAction('direct');
    } finally {
      setBusyAction(null);
    }
  };

  const runTestPrinter = async () => {
    if (working) return;
    setNotice(null);
    setRetryAction(null);
    setBusyAction('test');
    try {
      if (directCanAttempt) {
        const result = await printer.printTestDirect(
          settings,
          settings.shopName || 'ShopIQ Store',
          { autoConnect: true },
        );
        setNotice({
          kind: 'success',
          text: `Test receipt sent directly to POSIFLOW via ${
            result.mode === 'usb' ? 'USB' : 'Bluetooth'
          } (${result.bytes} bytes). Check the printed paper.`,
        });
      } else {
        await printer.printTest(settings, settings.shopName || 'ShopIQ Store');
        setNotice({
          kind: 'info',
          text: 'Test print dialog opened for the Windows/system printer driver. Select POSIFLOW 58printer and confirm.',
        });
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Test printing failed. Please try again.';
      setNotice({ kind: 'error', text: message });
      setRetryAction('test');
    } finally {
      setBusyAction(null);
    }
  };

  const handleRetry = () => {
    if (!retryAction || working) return;
    if (retryAction === 'direct') void runDirectThermalPrint();
    else if (retryAction === 'test') void runTestPrinter();
    else void runPrintBill();
  };

  const handleDownloadPdf = () => {
    setNotice(null);
    setRetryAction(null);
    printer.clearError();
    try {
      if (manualBill) {
        printer.downloadManualBillPdf(manualBill, settings, fallbackCashier);
      } else if (invoice) {
        printer.downloadPdf(invoice, settings, fallbackCashier);
      }
      setNotice({ kind: 'success', text: `PDF downloaded for ${billNo}.` });
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Could not download the PDF receipt.',
      });
    }
  };

  const retryLabel =
    retryAction === 'direct'
      ? 'Retry Direct Thermal Print'
      : retryAction === 'test'
        ? 'Retry Test Printer'
        : 'Retry Print Bill';

  return (
    <div className="pt-5 grid md:grid-cols-[minmax(0,330px)_minmax(0,1fr)] gap-5">
      <div className="flex flex-col items-center">
        <div className="w-full rounded-2xl border border-dashed border-slate-300 bg-slate-100/80 p-4 flex justify-center">
          {receiptReady ? (
            <div
              className="max-h-[58vh] max-w-full overflow-y-auto overflow-x-auto bg-white border border-slate-300"
              aria-label={`POSIFLOW 58mm receipt preview for ${billNo}`}
            >
              <style>{POSIFLOW_RECEIPT_BASE_CSS}</style>
              <div dangerouslySetInnerHTML={{ __html: receiptMarkup }} />
            </div>
          ) : (
            <div className="py-16 px-4 text-center text-xs font-semibold text-slate-500">
              Rendering receipt preview…
            </div>
          )}
        </div>
        {receiptReady && (
          <div className="text-[11px] text-slate-500 mt-2 text-center">
            {receiptConfig.paperWidthMm}mm paper •{' '}
            {receiptConfig.paperWidthMm === 80 ? '72mm' : '48mm'} printable width • 203 DPI • Arial
            bold thermal layout
          </div>
        )}
      </div>

      <div className="space-y-4">
        <div>
          <div className="inline-flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wider text-indigo-700 bg-indigo-50 border border-indigo-100 px-2.5 py-1 rounded-full">
            <Printer className="w-3.5 h-3.5" /> POSIFLOW 58mm Receipt
          </div>
          <h3 className="text-xl font-extrabold text-slate-900 mt-2">
            {billNo}
          </h3>
          <div className="text-xs text-slate-500 mt-1">
            {billKindLabel} • {billCustomerName} • ₹{billTotal.toFixed(2)}
          </div>
          <div className="text-[11px] text-slate-400 mt-1">
            Preview generated from the saved bill. Printing and reprinting use these same saved
            values and never create a new sale.
          </div>
        </div>

        <div className="rounded-2xl bg-slate-50 border border-slate-200 p-3.5 space-y-2 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="font-bold text-slate-500">Configured Mode</span>
            <span className="font-extrabold text-slate-800">{modeText(configuredMode)}</span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="font-bold text-slate-500">Printer Connection Status</span>
            <span
              className={`font-extrabold text-right ${
                connectedDirect
                  ? 'text-emerald-700'
                  : configuredMode === 'system'
                    ? 'text-indigo-700'
                    : 'text-amber-700'
              }`}
            >
              {connectionStatus}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="font-bold text-slate-500">Receipt Printer</span>
            <span className="font-extrabold text-slate-800 text-right">
              {settings.receiptPrinterName || 'POSIFLOW 58printer'}
            </span>
          </div>
          {connectedDirect && printer.deviceLabel && (
            <div className="flex items-center justify-between gap-2">
              <span className="font-bold text-slate-500">Connected Device</span>
              <span className="font-extrabold text-slate-700 text-right">
                {printer.deviceLabel}
              </span>
            </div>
          )}
          {connectedDirect && printer.connectionInfo && (
            <div className="text-[10px] text-slate-400 break-words text-right">
              {printer.connectionInfo}
            </div>
          )}
          <div className="flex items-center justify-between gap-2">
            <span className="font-bold text-slate-500">Auto Print After Save</span>
            <span className="font-extrabold text-slate-800">
              {settings.autoPrintReceipt ? 'Enabled' : 'Off'}
            </span>
          </div>

          {!directCanAttempt && (
            <div className="flex items-start gap-2 text-[11px] font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded-xl p-2.5">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span>
                Direct Thermal Print needs a USB Direct or Bluetooth Direct connection. Open
                Printer Settings to connect the POSIFLOW over WebUSB or Web Bluetooth (BLE GATT
                only). For a Windows-driver-only or Classic Bluetooth printer, use Print Bill for
                the browser/Windows dialog.
              </span>
            </div>
          )}
          {directConfigured && !connectedDirect && (
            <div className="flex items-start gap-2 text-[11px] font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded-xl p-2.5">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span>
                POSIFLOW is not connected yet. Direct Thermal Print will ask you to choose and
                connect the printer over {configuredMode === 'usb' ? 'WebUSB' : 'Web Bluetooth'}.
                Keep the printer free from other apps using the same connection.
              </span>
            </div>
          )}
        </div>

        {working && (
          <div className="space-y-1.5">
            <div className="flex justify-between text-[11px] font-bold text-slate-600">
              <span>
                {busyAction === 'direct'
                  ? 'Sending directly to POSIFLOW…'
                  : busyAction === 'test'
                    ? 'Sending test to printer…'
                    : 'Preparing print job…'}
              </span>
              <span>{progress}%</span>
            </div>
            <div className="h-1.5 rounded-full bg-slate-200 overflow-hidden">
              <div
                className="h-full bg-indigo-600 transition-all"
                style={{ width: `${Math.max(4, progress)}%` }}
              />
            </div>
          </div>
        )}

        {displayedNotice && (
          <div>
            <div
              role="status"
              className={`flex items-start gap-2 text-xs font-semibold rounded-xl p-3 border ${
                displayedNotice.kind === 'error'
                  ? 'text-rose-700 bg-rose-50 border-rose-200'
                  : displayedNotice.kind === 'info'
                    ? 'text-indigo-800 bg-indigo-50 border-indigo-200'
                    : 'text-emerald-800 bg-emerald-50 border-emerald-200'
              }`}
            >
              {displayedNotice.kind === 'error' ? (
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              ) : (
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              )}
              <span>{displayedNotice.text}</span>
            </div>
            {retryAction && !working && (
              <button
                type="button"
                onClick={handleRetry}
                className="mt-2 px-3.5 py-2 rounded-xl border border-rose-200 bg-white text-rose-700 text-xs font-extrabold hover:bg-rose-50 inline-flex items-center gap-1.5"
              >
                <RefreshCw className="w-3.5 h-3.5" /> {retryLabel}
              </button>
            )}
          </div>
        )}

        <div className="flex flex-wrap gap-2.5 pt-1">
          <button
            type="button"
            disabled={working || printer.busy || !receiptReady}
            onClick={() => void runPrintBill()}
            className="grad2 text-white px-4 py-2.5 rounded-2xl text-xs font-extrabold flex items-center gap-1.5 disabled:opacity-50 shadow-md shadow-indigo-500/20"
          >
            {busyAction === 'print' ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Printer className="w-4 h-4" />
            )}
            {busyAction === 'print' ? 'Opening Print…' : 'Print Bill'}
          </button>
          <button
            type="button"
            disabled={working || printer.busy || !receiptReady}
            onClick={() => void runDirectThermalPrint()}
            className="bg-indigo-700 hover:bg-indigo-800 text-white px-4 py-2.5 rounded-2xl text-xs font-extrabold flex items-center gap-1.5 disabled:opacity-50 shadow-md shadow-indigo-500/20"
            title="Send ESC/POS receipt directly to POSIFLOW over USB or Bluetooth without opening a browser print dialog or PDF"
          >
            {busyAction === 'direct' ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Zap className="w-4 h-4" />
            )}
            {busyAction === 'direct' ? 'Printing Direct…' : 'Direct Thermal Print'}
          </button>
          <button
            type="button"
            disabled={working || printer.busy}
            onClick={() => void runTestPrinter()}
            className="px-4 py-2.5 rounded-2xl border border-slate-200 bg-white text-xs font-extrabold text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5 disabled:opacity-50"
          >
            {busyAction === 'test' ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Printer className="w-4 h-4" />
            )}
            {busyAction === 'test' ? 'Testing…' : 'Test Printer'}
          </button>
          <button
            type="button"
            disabled={!receiptReady || working}
            onClick={handleDownloadPdf}
            className="px-4 py-2.5 rounded-2xl border border-slate-200 bg-white text-xs font-extrabold text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5 disabled:opacity-50"
          >
            <Download className="w-4 h-4" /> Download PDF
          </button>
          {onOpenPrinterSettings && (
            <button
              type="button"
              onClick={onOpenPrinterSettings}
              className="px-4 py-2.5 rounded-2xl border border-slate-200 bg-white text-xs font-extrabold text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5"
            >
              <Settings className="w-4 h-4" /> Printer Settings
            </button>
          )}
        </div>

        <div className="text-[11px] text-slate-500 leading-relaxed">
          <strong>Print Bill</strong> keeps the existing configured behavior: the browser/Windows
          print dialog in System Print Driver mode, or direct printing when USB/Bluetooth is
          selected and connected. <strong>Direct Thermal Print</strong> always sends ESC/POS
          raster data straight to the POSIFLOW 58printer over USB or Bluetooth and never opens the
          browser print dialog or downloads a PDF. The sale is already saved; printing or
          reprinting never changes stock, totals or payment status. No cutter command is sent
          because POSIFLOW 58printer has no auto cutter.
        </div>
      </div>
    </div>
  );
};
