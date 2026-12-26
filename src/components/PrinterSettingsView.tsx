import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Bluetooth,
  CheckCircle2,
  Info,
  Loader2,
  Printer,
  Save,
  Usb,
} from 'lucide-react';
import type { ReceiptConnectionType, StoreSettings } from '../types/shopiq.ts';
import type { PosiflowPrinterController } from '../hooks/usePosiflowPrinter.ts';
import { POSIFLOW_58 } from '../lib/receiptEscpos.ts';

interface PrinterSettingsViewProps {
  domainLabel: string;
  settings: StoreSettings;
  printer: PosiflowPrinterController;
  onSaveSettings: (next: Omit<StoreSettings, 'domainKey'>) => Promise<void>;
}

const DEFAULT_FOOTER = 'Thank you for shopping!\nVisit Again!';

function normalizeConnectionType(raw: ReceiptConnectionType | undefined): ReceiptConnectionType {
  if (raw === 'usb' || raw === 'bluetooth') return raw;
  return 'system';
}

export const PrinterSettingsView: React.FC<PrinterSettingsViewProps> = ({
  domainLabel,
  settings,
  printer,
  onSaveSettings,
}) => {
  const [printerName, setPrinterName] = useState(
    settings.receiptPrinterName || POSIFLOW_58.name,
  );
  const [connectionType, setConnectionType] = useState<ReceiptConnectionType>(
    normalizeConnectionType(settings.receiptConnectionType),
  );
  const [paperWidthMm, setPaperWidthMm] = useState<number>(
    Number(settings.receiptPaperWidthMm) === 80 ? 80 : 58,
  );
  const [textSize, setTextSize] = useState<number>(
    Number(settings.receiptTextSize) === 1
      ? 1
      : Number(settings.receiptTextSize) === 3
        ? 3
        : 2,
  );
  const [printerDensity, setPrinterDensity] = useState<number>(settings.printerDensity ?? 8);
  const [receiptHeader, setReceiptHeader] = useState(settings.receiptHeader || 'SHOPIQ');
  const [receiptFooter, setReceiptFooter] = useState(
    settings.receiptFooter || DEFAULT_FOOTER,
  );
  const [showSku, setShowSku] = useState(settings.receiptShowSku !== false);
  const [showTax, setShowTax] = useState(settings.receiptShowTax !== false);
  const [showDiscount, setShowDiscount] = useState(settings.receiptShowDiscount !== false);
  const [showPayment, setShowPayment] = useState(settings.receiptShowPayment !== false);
  const [autoPrintReceipt, setAutoPrintReceipt] = useState(
    Boolean(settings.autoPrintReceipt),
  );
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savedMessage, setSavedMessage] = useState<string | null>(null);
  const [testMessage, setTestMessage] = useState<string | null>(null);

  useEffect(() => {
    setPrinterName(settings.receiptPrinterName || POSIFLOW_58.name);
    setConnectionType(normalizeConnectionType(settings.receiptConnectionType));
    setPaperWidthMm(Number(settings.receiptPaperWidthMm) === 80 ? 80 : 58);
    setTextSize(
      Number(settings.receiptTextSize) === 1
        ? 1
        : Number(settings.receiptTextSize) === 3
          ? 3
          : 2,
    );
    setPrinterDensity(settings.printerDensity ?? 8);
    setReceiptHeader(settings.receiptHeader || 'SHOPIQ');
    setReceiptFooter(settings.receiptFooter || DEFAULT_FOOTER);
    setShowSku(settings.receiptShowSku !== false);
    setShowTax(settings.receiptShowTax !== false);
    setShowDiscount(settings.receiptShowDiscount !== false);
    setShowPayment(settings.receiptShowPayment !== false);
    setAutoPrintReceipt(Boolean(settings.autoPrintReceipt));
  }, [settings]);

  const buildDraftSettings = (): StoreSettings => ({
    ...settings,
    receiptPrinterName: printerName.trim() || POSIFLOW_58.name,
    receiptConnectionType: connectionType,
    receiptPaperWidthMm: paperWidthMm === 80 ? 80 : 58,
    receiptTextSize: textSize === 1 ? 1 : textSize === 3 ? 3 : 2,
    printerDensity: Math.min(15, Math.max(0, Math.floor(printerDensity || 0))),
    receiptHeader: receiptHeader.trim() || 'SHOPIQ',
    receiptFooter: receiptFooter.trim() || DEFAULT_FOOTER,
    receiptShowSku: showSku,
    receiptShowTax: showTax,
    receiptShowDiscount: showDiscount,
    receiptShowPayment: showPayment,
    autoPrintReceipt,
  });

  const draftSettings = buildDraftSettings();

  const isDirect = connectionType === 'usb' || connectionType === 'bluetooth';
  const selectedTransportSupported =
    connectionType === 'usb'
      ? printer.supported.usb
      : connectionType === 'bluetooth'
        ? printer.supported.bluetooth
        : true;
  const connectedViaSelected =
    printer.status === 'connected' && printer.connectionType === connectionType;
  const directSupported =
    connectionType === 'usb'
      ? printer.supported.usb
      : connectionType === 'bluetooth'
        ? printer.supported.bluetooth
        : false;

  const statusText =
    connectionType === 'system'
      ? 'Using the operating system print driver'
      : printer.status === 'connected'
        ? `Connected via ${printer.connectionType?.toUpperCase() ?? 'direct'}`
        : printer.status === 'connecting'
          ? 'Connecting…'
          : printer.status === 'disconnected'
            ? 'Not connected'
            : 'Ready';

  const handleConnect = async () => {
    if (connectionType === 'usb' || connectionType === 'bluetooth') {
      setTestMessage(null);
      await printer.connect(connectionType);
    }
  };

  const handleTestPrint = async () => {
    setTestMessage(null);
    setSaveError(null);
    try {
      const result = await printer.printTest(draftSettings, domainLabel);
      if (result.mode === 'system') {
        setTestMessage(
          'System print dialog opened. Choose the POSIFLOW 58printer with 58mm paper in the dialog.',
        );
      } else {
        setTestMessage(
          `Test receipt transmitted via ${result.mode === 'usb' ? 'USB' : 'Bluetooth'} (${result.bytes} bytes). Verify the printed output.`,
        );
      }
    } catch (err) {
      setTestMessage(err instanceof Error ? err.message : 'Test print failed.');
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSaveError(null);
    setSavedMessage(null);
    try {
      const { domainKey: _domainKey, ...baseSettings } = settings;
      const next = buildDraftSettings();
      const { domainKey: _draftDomainKey, ...nextWithoutDomain } = next;
      await onSaveSettings({ ...baseSettings, ...nextWithoutDomain });
      setSavedMessage('POSIFLOW printer settings saved.');
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Could not save printer settings.');
    } finally {
      setSaving(false);
    }
  };

  const sending = printer.printStatus === 'sending';
  const transmitted = printer.printStatus === 'transmitted';

  return (
    <div className="space-y-5 max-w-4xl pop">
      <div className="glass card p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-2xl grad2 text-white flex items-center justify-center">
            <Printer className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-2xl font-extrabold text-slate-900">Printer Settings</h1>
            <p className="text-xs sm:text-sm text-slate-500">
              Configure the POSIFLOW 58printer thermal receipt printer for {domainLabel}
            </p>
          </div>
        </div>
        <div className="text-[11px] font-bold text-slate-500 px-3 py-2 rounded-xl bg-slate-50 border border-slate-200">
          POSIFLOW 58printer • 58mm • ESC/POS
        </div>
      </div>

      <form onSubmit={handleSave} className="space-y-5">
        <section className="glass card p-5 sm:p-6 space-y-4">
          <div>
            <h2 className="text-base font-extrabold text-slate-900">Printer &amp; Connection</h2>
            <p className="text-xs text-slate-500 mt-1">
              Choose how ShopiQ sends receipts to the printer. Receipts are always generated only
              after the invoice has been saved.
            </p>
          </div>

          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-500 mb-1.5">
                Printer Name
              </label>
              <input
                type="text"
                required
                maxLength={80}
                value={printerName}
                onChange={(e) => setPrinterName(e.target.value)}
                placeholder={POSIFLOW_58.name}
                className="w-full px-4 py-2.5 rounded-2xl border border-slate-200 bg-white text-sm font-semibold"
              />
            </div>
            <div>
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-500 mb-1.5">
                Connection Type
              </label>
              <select
                value={connectionType}
                onChange={(e) => {
                  setConnectionType(normalizeConnectionType(e.target.value as ReceiptConnectionType));
                  setTestMessage(null);
                }}
                className="w-full px-4 py-2.5 rounded-2xl border border-slate-200 bg-white text-sm font-bold"
              >
                <option value="system">System Print Driver (recommended on Windows)</option>
                <option value="usb">USB Direct (WebUSB)</option>
                <option value="bluetooth">Bluetooth Direct (BLE / GATT)</option>
              </select>
            </div>
          </div>

          <div
            className={`rounded-2xl border p-4 space-y-3 ${
              connectionType === 'system'
                ? 'bg-indigo-50/60 border-indigo-100'
                : connectedViaSelected
                  ? 'bg-emerald-50/60 border-emerald-200'
                  : 'bg-amber-50/60 border-amber-200'
            }`}
          >
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <span
                  className={`mt-0.5 w-2.5 h-2.5 rounded-full shrink-0 ${
                    connectionType === 'system'
                      ? 'bg-indigo-500'
                      : printer.status === 'connected'
                        ? 'bg-emerald-500'
                        : printer.status === 'connecting'
                          ? 'bg-amber-500 animate-pulse'
                          : 'bg-slate-400'
                  }`}
                />
                <div>
                  <div className="text-sm font-extrabold text-slate-900">{statusText}</div>
                  {connectionType !== 'system' && printer.deviceLabel && (
                    <div className="text-xs text-slate-600 mt-0.5">
                      {printer.deviceLabel}
                      {printer.connectionInfo ? ` • ${printer.connectionInfo}` : ''}
                    </div>
                  )}
                  {connectionType === 'system' && (
                    <div className="text-xs text-slate-600 mt-0.5">
                      Install the POSIFLOW printer driver in Windows, set its paper width to 58mm,
                      and print through the browser/system dialog. No WebUSB or Bluetooth pairing
                      in ShopiQ is needed.
                    </div>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap gap-2 sm:justify-end">
                {isDirect && !connectedViaSelected && (
                  <button
                    type="button"
                    disabled={!selectedTransportSupported || printer.busy}
                    onClick={() => void handleConnect()}
                    className="grad2 text-white px-4 py-2.5 rounded-2xl text-xs font-extrabold inline-flex items-center gap-1.5 disabled:opacity-50"
                  >
                    {printer.status === 'connecting' ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : connectionType === 'usb' ? (
                      <Usb className="w-4 h-4" />
                    ) : (
                      <Bluetooth className="w-4 h-4" />
                    )}
                    {printer.status === 'connecting'
                      ? 'Connecting…'
                      : connectionType === 'usb'
                        ? 'Connect USB'
                        : 'Connect Bluetooth'}
                  </button>
                )}
                {printer.status === 'connected' && (
                  <button
                    type="button"
                    disabled={printer.busy}
                    onClick={() => void printer.disconnect()}
                    className="px-4 py-2.5 rounded-2xl border border-slate-200 bg-white text-xs font-extrabold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                  >
                    Disconnect
                  </button>
                )}
                <button
                  type="button"
                  disabled={printer.busy || sending || (isDirect && !connectedViaSelected)}
                  onClick={() => void handleTestPrint()}
                  className="px-4 py-2.5 rounded-2xl border border-slate-200 bg-white text-xs font-extrabold text-slate-700 hover:bg-slate-50 disabled:opacity-50 inline-flex items-center gap-1.5"
                >
                  {sending ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Printer className="w-4 h-4" />
                  )}
                  {sending ? `Sending ${printer.printProgress}%` : 'Test Print'}
                </button>
              </div>
            </div>

            {sending && (
              <div className="h-1.5 rounded-full bg-white/80 overflow-hidden">
                <div
                  className="h-full bg-indigo-600 transition-all"
                  style={{ width: `${Math.max(4, printer.printProgress)}%` }}
                />
              </div>
            )}

            {isDirect && !selectedTransportSupported && (
              <div className="flex items-start gap-2 text-xs text-amber-900 bg-white/70 rounded-xl p-3 border border-amber-200">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <div>
                  {connectionType === 'usb'
                    ? 'WebUSB is not available in this browser. Use Chrome/Edge over HTTPS or localhost, or switch to System Print Driver.'
                    : 'Web Bluetooth is not available in this browser. It requires Chrome/Edge over HTTPS/localhost. It also supports BLE devices only; if POSIFLOW 58printer uses Classic Bluetooth SPP, use System Print Driver.'}
                </div>
              </div>
            )}

            {isDirect && directSupported && !connectedViaSelected && (
              <div className="flex items-start gap-2 text-xs text-slate-600">
                <Info className="w-4 h-4 shrink-0 mt-0.5 text-slate-400" />
                <div>
                  {connectionType === 'usb'
                    ? 'Click Connect USB and choose the POSIFLOW printer from the browser chooser. Close any other app using the printer first.'
                    : 'Click Connect Bluetooth and choose the POSIFLOW 58printer from the browser chooser. Web Bluetooth cannot see Classic SPP-only devices. Connection details below help diagnose GATT compatibility.'}
                </div>
              </div>
            )}

            {printer.error && (
              <div className="flex items-start gap-2 text-xs font-semibold text-rose-700 bg-rose-50 rounded-xl p-3 border border-rose-200">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <div>{printer.error}</div>
              </div>
            )}

            {transmitted && printer.lastPrintAt && (
              <div className="flex items-center gap-2 text-xs font-bold text-emerald-700">
                <CheckCircle2 className="w-4 h-4" />
                Last receipt sent {new Date(printer.lastPrintAt).toLocaleTimeString('en-IN')}
                {printer.lastPrintMode === 'system'
                  ? ' via system print dialog.'
                  : ` (${printer.lastPrintBytes} bytes via ${printer.lastPrintMode?.toUpperCase() ?? 'direct'}).`}
              </div>
            )}

            {testMessage && (
              <div className="text-xs font-semibold text-slate-700 bg-white/80 rounded-xl p-3 border border-slate-200">
                {testMessage}
              </div>
            )}
          </div>
        </section>

        <section className="glass card p-5 sm:p-6 space-y-4">
          <div>
            <h2 className="text-base font-extrabold text-slate-900">Receipt Layout &amp; Content</h2>
            <p className="text-xs text-slate-500 mt-1">
              These fields control the thermal receipt rendered by ShopiQ. The receipt uses
              Unicode ₹ through the ESC/POS raster print path, so Indian rupee amounts print
              correctly without code-page changes.
            </p>
          </div>

          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-500 mb-1.5">
                Receipt Header
              </label>
              <input
                type="text"
                maxLength={40}
                value={receiptHeader}
                onChange={(e) => setReceiptHeader(e.target.value)}
                placeholder="SHOPIQ"
                className="w-full px-4 py-2.5 rounded-2xl border border-slate-200 bg-white text-sm font-semibold"
              />
              <div className="text-[11px] text-slate-400 mt-1">
                Printed as the main brand line at the top of every receipt.
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-slate-500 mb-1.5">
                  Paper Width
                </label>
                <select
                  value={paperWidthMm}
                  onChange={(e) => setPaperWidthMm(Number(e.target.value) === 80 ? 80 : 58)}
                  className="w-full px-4 py-2.5 rounded-2xl border border-slate-200 bg-white text-sm font-bold"
                >
                  <option value={58}>58mm (POSIFLOW)</option>
                  <option value={80}>80mm thermal</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-slate-500 mb-1.5">
                  Text Size
                </label>
                <select
                  value={textSize}
                  onChange={(e) => setTextSize(Number(e.target.value) || 2)}
                  className="w-full px-4 py-2.5 rounded-2xl border border-slate-200 bg-white text-sm font-bold"
                >
                  <option value={1}>Compact</option>
                  <option value={2}>Normal</option>
                  <option value={3}>Large</option>
                </select>
              </div>
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold uppercase tracking-wider text-slate-500 mb-1.5">
              Print Density (0–15)
            </label>
            <input
              type="number"
              min={0}
              max={15}
              value={printerDensity}
              onChange={(e) =>
                setPrinterDensity(
                  Math.min(15, Math.max(0, Math.floor(Number(e.target.value) || 0))),
                )
              }
              className="w-full sm:w-48 px-4 py-2.5 rounded-2xl border border-slate-200 bg-white text-sm font-bold tabular-nums"
            />
            <div className="text-[11px] text-slate-400 mt-1">
              Higher values make text, lines and barcodes darker. This shared thermal density is
              also used by the P58D barcode label printer.
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold uppercase tracking-wider text-slate-500 mb-1.5">
              Receipt Footer Message
            </label>
            <textarea
              rows={3}
              maxLength={240}
              value={receiptFooter}
              onChange={(e) => setReceiptFooter(e.target.value)}
              placeholder={DEFAULT_FOOTER}
              className="w-full px-4 py-2.5 rounded-2xl border border-slate-200 bg-white text-sm font-semibold resize-y"
            />
            <div className="text-[11px] text-slate-400 mt-1">
              Up to 4 lines. Line breaks are preserved on the printed receipt.
            </div>
          </div>

          <div className="grid sm:grid-cols-2 gap-3">
            {[
              {
                label: 'Show SKU / Barcode Line',
                desc: 'Print each item SKU below its name',
                checked: showSku,
                toggle: () => setShowSku((v) => !v),
              },
              {
                label: 'Show Tax Details',
                desc: 'Print the Tax row and GST tax note',
                checked: showTax,
                toggle: () => setShowTax((v) => !v),
              },
              {
                label: 'Show Discount',
                desc: 'Print subtotal before discount and a Discount row',
                checked: showDiscount,
                toggle: () => setShowDiscount((v) => !v),
              },
              {
                label: 'Show Payment Details',
                desc: 'Print payment method, amount received and balance',
                checked: showPayment,
                toggle: () => setShowPayment((v) => !v),
              },
            ].map((item) => (
              <label
                key={item.label}
                className="flex items-center justify-between gap-4 p-3.5 rounded-2xl bg-white border border-slate-200 cursor-pointer"
              >
                <div>
                  <div className="font-bold text-sm text-slate-900">{item.label}</div>
                  <div className="text-xs text-slate-500">{item.desc}</div>
                </div>
                <input
                  type="checkbox"
                  checked={item.checked}
                  onChange={item.toggle}
                  className="w-5 h-5 accent-indigo-600 rounded shrink-0"
                />
              </label>
            ))}
          </div>
        </section>

        <section className="glass card p-5 sm:p-6 space-y-3">
          <div>
            <h2 className="text-base font-extrabold text-slate-900">Printing Behaviour</h2>
            <p className="text-xs text-slate-500 mt-1">
              Auto Print only runs after the sale is saved successfully. A printer failure never
              cancels, duplicates or changes an invoice, stock movement or payment.
            </p>
          </div>
          <label className="flex items-center justify-between gap-4 p-3.5 rounded-2xl bg-white border border-slate-200 cursor-pointer">
            <div>
              <div className="font-bold text-sm text-slate-900">Auto Print Receipt After Bill Save</div>
              <div className="text-xs text-slate-500">
                OFF by default. When enabled, the saved invoice is sent to the POSIFLOW printer
                automatically after Generate Invoice. Use Reprint in Billing History for a manual copy.
              </div>
            </div>
            <input
              type="checkbox"
              checked={autoPrintReceipt}
              onChange={(e) => setAutoPrintReceipt(e.target.checked)}
              className="w-5 h-5 accent-indigo-600 rounded shrink-0"
            />
          </label>
        </section>

        <section className="p-4 rounded-2xl bg-amber-50/70 border border-amber-200 text-xs text-amber-950 space-y-2">
          <div className="font-extrabold text-amber-900 flex items-center gap-2">
            <Info className="w-4 h-4 shrink-0" /> Printer Troubleshooting
          </div>
          <div>
            <strong>Destination list is controlled by Windows and the browser:</strong> Print Bill
            opens the browser's native print dialog with <code>window.print()</code>. ShopiQ
            neither knows nor sets which printers are installed. Installed Windows printers — such
            as a POSIFLOW 58mm printer using the <strong>POS-58</strong> driver — appear in
            Chrome and Edge only when Windows exposes them to that browser session.
          </div>
          <div>
            <strong>If Edge lists POS-58 but Chrome shows only PDF destinations:</strong>
          </div>
          <ul className="list-disc pl-5 space-y-1">
            <li>
              Confirm both browsers run under the <strong>same Windows user account</strong>. A
              printer installed per-user for your normal account may not appear in Chrome if it is
              started as administrator, under another Windows profile, or inside a different
              desktop/session.
            </li>
            <li>
              Open Windows <strong>Settings → Bluetooth &amp; devices → Printers &amp; scanners</strong>,
              confirm POS-58 is present and not marked offline, and use
              <strong> Print a test page</strong>. Make sure the Windows printer name matches what
              you expect in Chrome (for example POS-58 or POSIFLOW 58printer).
            </li>
            <li>
              If the printer was added for another user only, remove it and re-add it while signed
              in as the Windows user that runs Chrome, or install the POS-58 driver for all users.
            </li>
            <li>
              Restart the Windows <strong>Print Spooler</strong> service
              (<code>services.msc</code> → Print Spooler → Restart), then fully restart Chrome and
              try Print Bill again.
            </li>
            <li>
              In Chrome's print dialog open <strong>More settings</strong> and use
              <strong> Print using system dialog</strong> if available; this opens the native
              Windows print dialog where POS-58 can be selected directly.
            </li>
            <li>
              Update or reinstall the POS-58 driver from the printer vendor, then verify the same
              printer appears in Notepad's print dialog in Chrome. If it does not appear there,
              the issue is outside ShopiQ.
            </li>
          </ul>
          <div>
            No website CSS or JavaScript can add a missing Windows printer to Chrome's destination
            list. ShopiQ keeps the receipt at 58mm paper width with a 48mm printable area and uses
            standard browser printing in both Chrome and Edge.
          </div>
        </section>

        <section className="p-4 rounded-2xl bg-slate-50 border border-slate-200 text-xs text-slate-600 space-y-2">
          <div className="font-extrabold text-slate-800">POSIFLOW 58printer notes</div>
          <div>
            <strong>Thermal specs:</strong> 58mm paper roll, ~48mm printable width (384 dots at
            203 DPI), ESC/POS raster printing, configurable print density (
            {printerDensity}/15).
          </div>
          <div>
            <strong>No auto cutter:</strong> POSIFLOW 58printer is a receipt printer without a
            cutter command; ShopiQ prints a clean bottom margin and feeds paper for tear-off.
          </div>
          <div>
            <strong>Bluetooth:</strong> Web Bluetooth supports BLE GATT devices only. If the
            chooser does not list the printer or the GATT service is not writable, the printer is
            likely using Classic SPP or a vendor protocol; use the System Print Driver (pair in
            Windows and print through the driver) instead.
          </div>
          <div>
            <strong>PDF and Preview:</strong> Preview, direct ESC/POS printing and PDF export all
            use the same saved invoice data, so Printed Bill, Preview and PDF stay consistent.
          </div>
        </section>

        {saveError && (
          <div className="flex items-start gap-2 text-xs font-semibold text-rose-700 bg-rose-50 rounded-2xl p-3.5 border border-rose-200">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <div>{saveError}</div>
          </div>
        )}
        {savedMessage && (
          <div className="flex items-center gap-2 text-xs font-bold text-emerald-700 bg-emerald-50 rounded-2xl p-3.5 border border-emerald-200">
            <CheckCircle2 className="w-4 h-4" />
            {savedMessage}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-end gap-3 pt-1">
          <button
            type="submit"
            disabled={saving}
            className="grad2 text-white px-5 py-3 rounded-2xl text-sm font-extrabold shadow-lg shadow-indigo-500/20 inline-flex items-center gap-2 disabled:opacity-60"
          >
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
            {saving ? 'Saving…' : 'Save Printer Settings'}
          </button>
        </div>
      </form>
    </div>
  );
};
