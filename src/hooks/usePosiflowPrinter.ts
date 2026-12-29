import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  InvoiceRecord,
  ManualBillRecord,
  ReceiptConnectionType,
  StoreSettings,
} from '../types/shopiq.ts';
import type { PrinterConnection, PrinterConnectionType } from '../lib/escpos.ts';
import {
  buildInvoiceReceiptDocument,
  buildManualBillReceiptDocument,
  buildReceiptEscPos,
  buildTestReceiptDocument,
  connectReceiptPrinter,
  isReceiptDirectTransportSupported,
  receiptRenderConfigFromSettings,
  type ReceiptDocument,
} from '../lib/receiptEscpos.ts';
import {
  buildPosiflowReceiptHtml,
  printReceiptHtmlWithSystemDialog,
} from '../lib/receiptHtml.ts';
import { downloadInvoiceReceiptPdf, downloadManualBillReceiptPdf } from '../lib/receiptPdf.ts';

export type ReceiptPrinterStatus = 'disconnected' | 'connecting' | 'connected';
export type ReceiptPrintStatus = 'idle' | 'sending' | 'transmitted' | 'error';
export type ReceiptDirectType = 'usb' | 'bluetooth';

export interface ReceiptPrintResult {
  mode: ReceiptConnectionType;
  bytes: number;
}

function normalizeMode(raw: ReceiptConnectionType | undefined): ReceiptConnectionType {
  if (raw === 'usb' || raw === 'bluetooth') return raw;
  return 'system';
}

function modeLabel(mode: ReceiptConnectionType): string {
  if (mode === 'usb') return 'USB Direct';
  if (mode === 'bluetooth') return 'Bluetooth Direct';
  return 'System Print Driver';
}

export function usePosiflowPrinter() {
  const connRef = useRef<PrinterConnection | null>(null);
  const connectErrorRef = useRef<string | null>(null);
  const [status, setStatus] = useState<ReceiptPrinterStatus>('disconnected');
  const [connectionType, setConnectionType] = useState<PrinterConnectionType | null>(null);
  const [deviceLabel, setDeviceLabel] = useState('');
  const [connectionInfo, setConnectionInfo] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [printStatus, setPrintStatus] = useState<ReceiptPrintStatus>('idle');
  const [printProgress, setPrintProgress] = useState(0);
  const [lastPrintBytes, setLastPrintBytes] = useState(0);
  const [lastPrintAt, setLastPrintAt] = useState<number | null>(null);
  const [lastPrintMode, setLastPrintMode] = useState<ReceiptConnectionType | null>(null);
  const [supported, setSupported] = useState<Record<ReceiptDirectType, boolean>>({
    usb: false,
    bluetooth: false,
  });

  useEffect(() => {
    setSupported({
      usb: isReceiptDirectTransportSupported('usb'),
      bluetooth: isReceiptDirectTransportSupported('bluetooth'),
    });
    return () => {
      const conn = connRef.current;
      connRef.current = null;
      if (conn) void conn.close().catch(() => {});
    };
  }, []);

  const disconnect = useCallback(async () => {
    const conn = connRef.current;
    connRef.current = null;
    if (conn) {
      try {
        await conn.close();
      } catch {
        // Ignore close failures; the stale reference is already cleared.
      }
    }
    setStatus('disconnected');
    setConnectionType(null);
    setDeviceLabel('');
    setConnectionInfo('');
    setError(null);
    setPrintStatus('idle');
    setPrintProgress(0);
  }, []);

  const connect = useCallback(
    async (type: ReceiptDirectType): Promise<boolean> => {
      connectErrorRef.current = null;
      setError(null);
      setStatus('connecting');
      setBusy(true);
      try {
        const previous = connRef.current;
        connRef.current = null;
        if (previous) {
          try {
            await previous.close();
          } catch {
            // Ignore an old connection that is already closed.
          }
        }
        const conn = await connectReceiptPrinter(type);
        connRef.current = conn;
        setConnectionType(conn.type);
        setDeviceLabel(conn.label);
        setConnectionInfo(conn.info ?? '');
        setStatus('connected');
        setPrintStatus('idle');
        setPrintProgress(0);

        conn.onDisconnect?.(() => {
          if (connRef.current !== conn) return;
          connRef.current = null;
          setStatus('disconnected');
          setConnectionType(null);
          setDeviceLabel('');
          setConnectionInfo('');
          setError('POSIFLOW printer disconnected. Reconnect it to continue printing.');
          setPrintStatus((prev) => (prev === 'sending' ? 'error' : prev));
        });
        return true;
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Could not connect to the printer.';
        connectErrorRef.current = message;
        setError(message);
        setStatus('disconnected');
        setConnectionType(null);
        setDeviceLabel('');
        setConnectionInfo('');
        return false;
      } finally {
        setBusy(false);
      }
    },
    [],
  );

  const sendBytes = useCallback(async (bytes: Uint8Array): Promise<ReceiptPrintResult> => {
    const conn = connRef.current;
    if (!conn) {
      const message = 'POSIFLOW printer is not connected. Connect it in Printer Settings first.';
      setError(message);
      setPrintStatus('error');
      throw new Error(message);
    }
    if (conn.isConnected && !conn.isConnected()) {
      connRef.current = null;
      setStatus('disconnected');
      setConnectionType(null);
      setDeviceLabel('');
      setConnectionInfo('');
      const message = 'POSIFLOW printer is disconnected. Reconnect it and try again.';
      setError(message);
      setPrintStatus('error');
      throw new Error(message);
    }
    if (bytes.length === 0) {
      const message = 'No printable receipt data was generated.';
      setError(message);
      setPrintStatus('error');
      throw new Error(message);
    }

    setBusy(true);
    setError(null);
    setPrintStatus('sending');
    setPrintProgress(0);
    try {
      let lastReportedProgress = 0;
      await conn.write(bytes, (sent, total) => {
        const pct = total > 0 ? Math.min(100, Math.round((sent / total) * 100)) : 0;
        if (pct === 100 || pct - lastReportedProgress >= 5) {
          lastReportedProgress = pct;
          setPrintProgress(pct);
        }
      });
      if (conn.isConnected && !conn.isConnected()) {
        connRef.current = null;
        setStatus('disconnected');
        setConnectionType(null);
        setDeviceLabel('');
        setConnectionInfo('');
        throw new Error('POSIFLOW printer disconnected before the receipt finished sending.');
      }
      setPrintProgress(100);
      setLastPrintBytes(bytes.length);
      setLastPrintAt(Date.now());
      setLastPrintMode(conn.type === 'usb' ? 'usb' : 'bluetooth');
      setPrintStatus('transmitted');
      return { mode: conn.type === 'usb' ? 'usb' : 'bluetooth', bytes: bytes.length };
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Direct receipt printing failed.';
      setError(message);
      setPrintStatus('error');
      if (conn.isConnected && !conn.isConnected()) {
        connRef.current = null;
        setStatus('disconnected');
        setConnectionType(null);
        setDeviceLabel('');
        setConnectionInfo('');
      }
      throw err;
    } finally {
      setBusy(false);
    }
  }, []);

  const printSystem = useCallback(
    async (
      doc: ReceiptDocument,
      settings: StoreSettings,
      title: string,
    ): Promise<ReceiptPrintResult> => {
      setBusy(true);
      setError(null);
      setPrintStatus('sending');
      setPrintProgress(0);
      try {
        const config = receiptRenderConfigFromSettings(settings);
        const html = buildPosiflowReceiptHtml(doc, config, title);
        setPrintProgress(60);
        await printReceiptHtmlWithSystemDialog(html, title);
        setPrintProgress(100);
        setLastPrintBytes(0);
        setLastPrintAt(Date.now());
        setLastPrintMode('system');
        setPrintStatus('transmitted');
        return { mode: 'system', bytes: 0 };
      } catch (err) {
        const message = err instanceof Error ? err.message : 'System printing failed.';
        setError(message);
        setPrintStatus('error');
        throw err;
      } finally {
        setBusy(false);
      }
    },
    [],
  );

  const printDocument = useCallback(
    async (
      doc: ReceiptDocument,
      settings: StoreSettings,
      title: string,
    ): Promise<ReceiptPrintResult> => {
      setError(null);
      const mode = normalizeMode(settings.receiptConnectionType);
      if (mode === 'system') {
        return printSystem(doc, settings, title);
      }
      const conn = connRef.current;
      if (!conn || conn.type !== mode) {
        const message = `POSIFLOW is configured for ${modeLabel(mode)} but is not connected via ${
          mode === 'usb' ? 'USB' : 'Bluetooth'
        }. Open Printer Settings to connect it.`;
        setError(message);
        setPrintStatus('error');
        throw new Error(message);
      }
      const bytes = buildReceiptEscPos(doc, settings);
      return sendBytes(bytes);
    },
    [printSystem, sendBytes],
  );

  const printDocumentDirect = useCallback(
    async (
      doc: ReceiptDocument,
      settings: StoreSettings,
      options: { autoConnect?: boolean } = {},
    ): Promise<ReceiptPrintResult> => {
      setError(null);
      let conn = connRef.current;
      if (conn?.isConnected && !conn.isConnected()) {
        connRef.current = null;
        conn = null;
        setStatus('disconnected');
        setConnectionType(null);
        setDeviceLabel('');
        setConnectionInfo('');
      }

      if (!conn) {
        const configured = settings.receiptConnectionType;
        if (options.autoConnect && (configured === 'usb' || configured === 'bluetooth')) {
          const connected = await connect(configured);
          if (!connected) {
            const message =
              connectErrorRef.current ||
              `Could not connect to POSIFLOW over ${configured === 'usb' ? 'USB' : 'Bluetooth'}.`;
            setError((prev) => prev ?? message);
            setPrintStatus('error');
            throw new Error(message);
          }
          conn = connRef.current;
        }
      }

      if (!conn) {
        const configured = normalizeMode(settings.receiptConnectionType);
        const message =
          configured === 'system'
            ? 'Direct Thermal Print needs a USB or Bluetooth direct connection to the POSIFLOW printer. Open Printer Settings, select USB Direct or Bluetooth Direct, and connect the printer. Use Print Bill for the Windows/browser print dialog.'
            : `POSIFLOW is not connected via ${
                configured === 'usb' ? 'USB' : 'Bluetooth'
              }. Open Printer Settings to connect it, then retry Direct Thermal Print.`;
        setError(message);
        setPrintStatus('error');
        throw new Error(message);
      }

      const bytes = buildReceiptEscPos(doc, settings);
      return sendBytes(bytes);
    },
    [connect, sendBytes],
  );

  const printInvoiceDirect = useCallback(
    async (
      invoice: InvoiceRecord,
      settings: StoreSettings,
      fallbackCashier = '',
      options: { autoConnect?: boolean } = {},
    ): Promise<ReceiptPrintResult> => {
      try {
        const doc = buildInvoiceReceiptDocument(invoice, settings, fallbackCashier);
        return await printDocumentDirect(doc, settings, options);
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Direct thermal printing failed.';
        setError(message);
        setPrintStatus('error');
        throw err instanceof Error ? err : new Error(message);
      }
    },
    [printDocumentDirect],
  );

  const printTestDirect = useCallback(
    async (
      settings: StoreSettings,
      fallbackBusinessName = 'ShopIQ Store',
      options: { autoConnect?: boolean } = {},
    ): Promise<ReceiptPrintResult> => {
      try {
        const doc = buildTestReceiptDocument(settings, fallbackBusinessName);
        return await printDocumentDirect(doc, settings, options);
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Test printing failed.';
        setError(message);
        setPrintStatus('error');
        throw err instanceof Error ? err : new Error(message);
      }
    },
    [printDocumentDirect],
  );

  const printInvoice = useCallback(
    async (
      invoice: InvoiceRecord,
      settings: StoreSettings,
      fallbackCashier = '',
    ): Promise<ReceiptPrintResult> => {
      try {
        const doc = buildInvoiceReceiptDocument(invoice, settings, fallbackCashier);
        return await printDocument(doc, settings, `${invoice.invoiceNo || 'Invoice'} Receipt`);
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Receipt printing failed.';
        setError((prev) => prev ?? message);
        setPrintStatus('error');
        throw err;
      }
    },
    [printDocument],
  );

  const printTest = useCallback(
    async (
      settings: StoreSettings,
      fallbackBusinessName = 'ShopIQ Store',
    ): Promise<ReceiptPrintResult> => {
      try {
        const doc = buildTestReceiptDocument(settings, fallbackBusinessName);
        return await printDocument(doc, settings, 'POSIFLOW Receipt Test Print');
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Test printing failed.';
        setError((prev) => prev ?? message);
        setPrintStatus('error');
        throw err;
      }
    },
    [printDocument],
  );

  const downloadPdf = useCallback(
    (invoice: InvoiceRecord, settings: StoreSettings, fallbackCashier = '') => {
      downloadInvoiceReceiptPdf(invoice, settings, fallbackCashier);
    },
    [],
  );

  const printManualBill = useCallback(
    async (
      bill: ManualBillRecord,
      settings: StoreSettings,
      fallbackCashier = '',
    ): Promise<ReceiptPrintResult> => {
      try {
        const doc = buildManualBillReceiptDocument(bill, settings, fallbackCashier);
        return await printDocument(doc, settings, `${bill.billNo || 'Manual Bill'} Receipt`);
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Receipt printing failed.';
        setError((prev) => prev ?? message);
        setPrintStatus('error');
        throw err;
      }
    },
    [printDocument],
  );

  const printManualBillDirect = useCallback(
    async (
      bill: ManualBillRecord,
      settings: StoreSettings,
      fallbackCashier = '',
      options: { autoConnect?: boolean } = {},
    ): Promise<ReceiptPrintResult> => {
      try {
        const doc = buildManualBillReceiptDocument(bill, settings, fallbackCashier);
        return await printDocumentDirect(doc, settings, options);
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Direct thermal printing failed.';
        setError(message);
        setPrintStatus('error');
        throw err instanceof Error ? err : new Error(message);
      }
    },
    [printDocumentDirect],
  );

  const downloadManualBillPdf = useCallback(
    (bill: ManualBillRecord, settings: StoreSettings, fallbackCashier = '') => {
      downloadManualBillReceiptPdf(bill, settings, fallbackCashier);
    },
    [],
  );

  return {
    status,
    connectionType,
    deviceLabel,
    connectionInfo,
    error,
    busy,
    supported,
    printStatus,
    printProgress,
    lastPrintBytes,
    lastPrintAt,
    lastPrintMode,
    connect,
    disconnect,
    printInvoice,
    printInvoiceDirect,
    printManualBill,
    printManualBillDirect,
    printTest,
    printTestDirect,
    downloadPdf,
    downloadManualBillPdf,
    clearError: () => setError(null),
  };
}

export type PosiflowPrinterController = ReturnType<typeof usePosiflowPrinter>;
