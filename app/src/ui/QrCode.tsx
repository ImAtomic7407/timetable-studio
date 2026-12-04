import qrcode from "qrcode-generator";

/**
 * A payload drawn as a QR, at whatever size the layout gives it. Error
 * correction M with a four-module quiet zone: the same settings the printed
 * cards use, so a card and a screen scan alike.
 */
export function QrCode({ payload, size = 220, title, fluid = false }: { payload: string; size?: number; title?: string; fluid?: boolean }) {
  const qr = qrcode(0, "M");
  qr.addData(payload);
  qr.make();

  return (
    <div
      className={fluid ? "qr-render fluid" : "qr-render"}
      style={fluid ? undefined : { width: size, height: size }}
      role="img"
      aria-label={title ?? "Sign-in code"}
      dangerouslySetInnerHTML={{ __html: qr.createSvgTag({ scalable: true, margin: 4 }) }}
    />
  );
}
