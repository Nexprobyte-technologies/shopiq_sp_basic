import { useCallback, useEffect, useRef, useState } from 'react';
import type { Product } from '../types/shopiq.ts';
import {
  buildEscPosLabels,
  buildEscPosTestLabel,
  connectP58D,
  isPrinterTransportSupported,
  type PrinterConnection,
  type PrinterConnectionType,
} from '../lib/escpos.ts';
import type { LabelPrintConfig } from '../lib/labelPrint.ts';

export type PrinterStatus = 'disconnected' | 'connecting' | 'connected';
export type PrintStatus = 'idle' | 'sending' | 'transmitted' | 'error';

export function useP58DPrinter() {
  const connRef = useRef<PrinterConnection | null>(null);
  const [status, setStatus] = useState<PrinterStatus>('disconnected');
  const [connectionType, setConnectionType] = useState<PrinterConnectionType | null>(null);
  const [deviceLabel, setDeviceLabel] = useState<string>('');
  const [connectionInfo, setConnectionInfo] = useState<string>('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [printStatus, setPrintStatus] = useState<PrintStatus>('idle');
  const [printProgress, setPrintProgress] = useState<number>(0);
  const [lastPrintBytes, setLastPrintBytes] = useState<number>(0);
  const [lastPrintAt, setLastPrintAt] = useState<number | null>(null);
  const [supported, setSupported] = useState<Record<PrinterConnectionType, boolean>>({
    usb: false,
    serial: false,
    bluetooth: false,
  });

  useEffect(() => {
    setSupported({
      usb: isPrinterTransportSupported('usb'),
      serial: isPrinterTransportSupported('serial'),
      bluetooth: isPrinterTransportSupported('bluetooth'),
    });
    return () => {
      const conn = connRef.current;
      connRef.current = null;
      if (conn) {
        void conn.close().catch(() => {});
      }
    };
  }, []);

  const disconnect = useCallback(async () => {
    const conn = connRef.current;
    connRef.current = null;
    if (conn) {
      try {
        await conn.close();
      } catch {}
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
    async (type: PrinterConnectionType, options: { baudRate?: number } = {}) => {
      setError(null);
      setStatus('connecting');
      setBusy(true);
      try {
        const previous = connRef.current;
        connRef.current = null;
        if (previous) {
          try {
            await previous.close();
          } catch {}
        }
        const conn = await connectP58D(type, options);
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
          setError('Printer disconnected. Reconnect the P58D to continue printing.');
          setPrintStatus((prev) => (prev === 'sending' ? 'error' : prev));
        });
        return true;
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Could not connect to the printer.';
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

  const sendBytes = useCallback(async (bytes: Uint8Array) => {
    const conn = connRef.current;
    if (!conn) {
      const message = 'Printer is not connected. Connect P58D or use the browser print fallback.';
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
      const message = 'Printer is disconnected. Reconnect the P58D and try again.';
      setError(message);
      setPrintStatus('error');
      throw new Error(message);
    }
    if (bytes.length === 0) {
      const message = 'No printable label data was generated.';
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
      // Verify the link is still alive after the final packet. A resolved
      // write only means the bytes left the browser, not that paper printed.
      if (conn.isConnected && !conn.isConnected()) {
        connRef.current = null;
        setStatus('disconnected');
        setConnectionType(null);
        setDeviceLabel('');
        setConnectionInfo('');
        throw new Error('Printer disconnected before the label finished sending.');
      }
      setPrintProgress(100);
      setLastPrintBytes(bytes.length);
      setLastPrintAt(Date.now());
      setPrintStatus('transmitted');
      return bytes.length;
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Direct printing failed.';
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

  const printCopies = useCallback(
    async (copies: Product[], config: LabelPrintConfig) => {
      const bytes = buildEscPosLabels(copies, config);
      return sendBytes(bytes);
    },
    [sendBytes],
  );

  const printTest = useCallback(
    async (config: LabelPrintConfig) => {
      const bytes = buildEscPosTestLabel(config);
      return sendBytes(bytes);
    },
    [sendBytes],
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
    connect,
    disconnect,
    printCopies,
    printTest,
    clearError: () => setError(null),
  };
}
