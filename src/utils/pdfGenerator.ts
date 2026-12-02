import jsPDF from 'jspdf';
import 'jspdf-autotable';
import { Cotizacion, Pedido } from '../types';
import {
  formatCurrency,
  formatDate,
  formatDisplayTamano,
  formatSafePdfClientName,
  parseCleanPedidoExtras,
} from './formatters';
import { LOGO_DELICIAS_BASE64 } from './logoBase64';
import { ICON_DELIVERY_PNG, ICON_STORE_PNG } from './pdfIcons';

// Extensión para que TypeScript reconozca autoTable en jsPDF
declare module 'jspdf' {
  interface jsPDF {
    autoTable: (options: any) => jsPDF;
  }
}

/**
 * Descarga el PDF de manera segura y compatible con iOS Safari y navegadores móviles
 * evitando que la pestaña actual sea reemplazada o forzada a recargar.
 */
function descargarPdfSeguro(doc: jsPDF, nombreArchivo: string) {
  try {
    const isIOS = typeof navigator !== 'undefined' && (
      /iPad|iPhone|iPod/.test(navigator.userAgent || '') ||
      (navigator.platform === 'MacIntel' && (navigator.maxTouchPoints || 0) > 1)
    );

    const blob = doc.output('blob');
    const blobUrl = URL.createObjectURL(blob);

    if (isIOS) {
      // En iOS Safari, abrir explícitamente en una nueva ventana sin sobrescribir la app
      const nuevaPestana = window.open(blobUrl, '_blank', 'noopener,noreferrer');
      if (!nuevaPestana) {
        const link = document.createElement('a');
        link.href = blobUrl;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.download = nombreArchivo;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
      }
    } else {
      const link = document.createElement('a');
      link.href = blobUrl;
      link.download = nombreArchivo;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setTimeout(() => URL.revokeObjectURL(blobUrl), 15000);
    }
  } catch (err) {
    console.warn('Fallback a doc.save:', err);
    doc.save(nombreArchivo);
  }
}

/**
 * Genera y descarga un PDF profesional de Cotización
 */
export function generarPdfCotizacion(cotizacion: Cotizacion): void {
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
  });

  // Colores de la marca
  const chocolateColor: [number, number, number] = [93, 64, 55]; // #5D4037
  const frambuesaColor: [number, number, number] = [233, 30, 99]; // #E91E63
  const trigoColor: [number, number, number] = [197, 160, 118]; // #C5A076
  const cremaColor: [number, number, number] = [253, 244, 224]; // #FDF4E0
  const verdeColor: [number, number, number] = [16, 122, 64]; // #107A40

  // Encabezado superior con barra frambuesa
  doc.setFillColor(...frambuesaColor);
  doc.rect(0, 0, 210, 8, 'F');

  // Membrete con Logo Oficial
  try {
    doc.addImage(LOGO_DELICIAS_BASE64, 'JPEG', 14, 12, 28, 28);
  } catch (err) {
    console.error('Error insertando logo en cotización:', err);
  }

  doc.setTextColor(...chocolateColor);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(20);
  doc.text('DELICIAS DEL VALLE', 46, 21);

  doc.setFontSize(10);
  doc.setFont('helvetica', 'italic');
  doc.setTextColor(...trigoColor);
  doc.text('Pastelería y Panadería Artesanal', 46, 27);

  doc.setFont('helvetica', 'normal');
  doc.setTextColor(100, 100, 100);
  doc.setFontSize(9);
  doc.text('Tel / WhatsApp: +1 (849) 522-9264', 46, 33);
  doc.text('Instagram: @deliciasdelvallerd', 46, 38);

  // Recuadro de Cotización (Lado derecho)
  doc.setFillColor(...cremaColor);
  doc.roundedRect(130, 14, 66, 28, 3, 3, 'F');
  doc.setDrawColor(...trigoColor);
  doc.roundedRect(130, 14, 66, 28, 3, 3, 'D');

  doc.setTextColor(...frambuesaColor);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.text('COTIZACIÓN', 135, 22.5);

  doc.setFont('helvetica', 'normal');
  doc.setTextColor(...chocolateColor);
  doc.setFontSize(9);
  doc.text(`Fecha: ${formatDate(cotizacion.fecha_emision)}`, 135, 29.5);
  doc.text(`Validez: ${cotizacion.validez_dias} días`, 135, 36);

  // Separador dorado
  doc.setDrawColor(...trigoColor);
  doc.setLineWidth(0.5);
  doc.line(14, 46, 196, 46);

  // Datos del Cliente (Columna Izquierda)
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(...chocolateColor);
  doc.text('CLIENTE & CONTACTO', 14, 52);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(60, 60, 60);
  doc.text(`Cliente: ${cotizacion.cliente_nombre}`, 14, 57);
  doc.text(`Teléfono: ${cotizacion.cliente_telefono}`, 14, 62);
  if (cotizacion.cliente_email) {
    doc.text(`Email: ${cotizacion.cliente_email}`, 14, 67);
  }

  // Datos de Logística & Despacho (Columna Derecha)
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(...chocolateColor);
  doc.text('LOGÍSTICA & ENTREGA', 110, 52);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(60, 60, 60);
  if (cotizacion.fecha_evento) {
    doc.text(`Fecha Evento: ${formatDate(cotizacion.fecha_evento)}`, 110, 57);
  }

  const esDelivery = cotizacion.tipo_despacho === 'delivery' || Boolean(cotizacion.direccion_entrega);
  let tableStartY = 74;

  if (esDelivery) {
    doc.text('Modalidad:', 110, 62);
    try {
      doc.addImage(ICON_DELIVERY_PNG, 'PNG', 127, 58.2, 4.5, 4.5);
    } catch (e) {
      console.error('Error insertando icono delivery:', e);
    }
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(...frambuesaColor);
    doc.text('Envío a Domicilio', 133, 62);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(60, 60, 60);

    const dir = cotizacion.direccion_entrega || 'Dirección acordada';
    const dirCorta = dir.length > 44 ? dir.substring(0, 42) + '...' : dir;
    doc.text(`Dirección: ${dirCorta}`, 110, 67);
    if (cotizacion.punto_referencia) {
      const refCorta = cotizacion.punto_referencia.length > 44 ? cotizacion.punto_referencia.substring(0, 42) + '...' : cotizacion.punto_referencia;
      doc.text(`Ref: ${refCorta}`, 110, 72);
      tableStartY = 78;
    }
    if (cotizacion.repartidor_nombre) {
      const telRep = cotizacion.repartidor_telefono ? ` (${cotizacion.repartidor_telefono})` : '';
      const repY = cotizacion.punto_referencia ? 77 : 72;
      doc.text(`Repartidor: ${cotizacion.repartidor_nombre}${telRep}`, 110, repY);
      tableStartY = repY + 6;
    }
    // Nota de confirmación de dirección
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(7.5);
    doc.setTextColor(...frambuesaColor);
    doc.text('* Favor confirmar si la dirección y referencia son exactas.', 110, tableStartY);
    tableStartY += 5;
  } else {
    doc.text('Modalidad:', 110, 62);
    try {
      doc.addImage(ICON_STORE_PNG, 'PNG', 127, 58.2, 4.5, 4.5);
    } catch (e) {
      console.error('Error insertando icono taller:', e);
    }
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(...chocolateColor);
    doc.text('Retiro en Taller', 133, 62);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(60, 60, 60);
    doc.text(`Ubicación: Taller Delicias del Valle`, 110, 67);
    tableStartY = 74;
  }

  if (cotizacion.cliente_email && tableStartY < 74) {
    tableStartY = 74;
  }

  // Concepto / Descripción general de la cotización
  if (cotizacion.descripcion) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(...chocolateColor);
    doc.text(`Concepto / Descripción: ${cotizacion.descripcion.substring(0, 90)}`, 14, tableStartY + 2);
    tableStartY += 6;
  }

  // Tabla de Productos / Items (Solo tamaño, masa, relleno, decoración y extras sin variables internas)
  const tableData = cotizacion.items.map((item, index) => {
    let descripcion = '';
    const isExtra = item.es_extra || (!item.receta_id && Boolean(item.tamano_porciones?.toLowerCase().includes('extra')));
    if (isExtra) {
      descripcion = `[EXTRA DE LA ORDEN] ${item.receta_nombre}`;
      if (item.dedicatoria) {
        descripcion += `\n• Detalle / Dedicatoria: "${item.dedicatoria}"`;
      }
    } else {
      descripcion = `${item.receta_nombre}\n• Tamaño: ${formatDisplayTamano(item.tamano_porciones)}`;
      if (item.masa_base && !item.masa_base.toLowerCase().startsWith('ningun') && !item.masa_base.toLowerCase().startsWith('no aplica')) {
        descripcion += ` | Masa: ${item.masa_base}`;
      }
      if (item.relleno && !item.relleno.toLowerCase().startsWith('ningun') && !item.relleno.toLowerCase().startsWith('no aplica')) {
        descripcion += ` | Relleno: ${item.relleno}`;
      }
      const hasDecoracion =
        Boolean(item.decoracion) &&
        !item.decoracion!.toLowerCase().startsWith('ningun') &&
        !item.decoracion!.toLowerCase().startsWith('no aplica');
      const hasEmpaque =
        Boolean(item.empaque) &&
        !item.empaque!.toLowerCase().startsWith('ningun') &&
        !item.empaque!.toLowerCase().startsWith('no aplica');

      if (hasDecoracion) {
        descripcion += `\n• Decoración: ${item.decoracion}`;
        if (hasEmpaque) {
          descripcion += ` | Empaque: ${item.empaque}`;
        }
      } else if (hasEmpaque) {
        descripcion += `\n• Empaque: ${item.empaque}`;
      }
      if (item.dedicatoria) descripcion += `\n• Dedicatoria: "${item.dedicatoria}"`;
      if (item.extras && item.extras.length > 0) {
        descripcion += `\n• Extras: ${item.extras.map(e => e.cantidad && e.cantidad > 1 ? `${e.nombre} (x${e.cantidad})` : e.nombre).join(', ')}`;
      }
    }

    return [
      (index + 1).toString(),
      descripcion,
      item.cantidad.toString(),
      formatCurrency(item.precio_unitario),
      formatCurrency(item.subtotal),
    ];
  });

  doc.autoTable({
    startY: tableStartY,
    head: [['#', 'Descripción y Especificaciones', 'Cant.', 'Precio Unit.', 'Subtotal']],
    body: tableData,
    theme: 'grid',
    headStyles: {
      fillColor: chocolateColor,
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: 9,
      halign: 'center',
    },
    bodyStyles: {
      fontSize: 8.5,
      textColor: [50, 50, 50],
      cellPadding: 3,
    },
    columnStyles: {
      0: { halign: 'center', cellWidth: 10 },
      1: { cellWidth: 105 },
      2: { halign: 'center', cellWidth: 15 },
      3: { halign: 'right', cellWidth: 26 },
      4: { halign: 'right', cellWidth: 26 },
    },
    alternateRowStyles: {
      fillColor: [253, 251, 247],
    },
  });

  const finalY = (doc as any).lastAutoTable.finalY + 8;

  // Resumen de Totales (Lado Derecho)
  const rightX = 135;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(80, 80, 80);

  doc.text('Subtotal:', rightX, finalY);
  doc.text(formatCurrency(cotizacion.subtotal), 196, finalY, { align: 'right' });

  let offset = 6;
  if (cotizacion.descuento > 0) {
    doc.text('Descuento:', rightX, finalY + offset);
    doc.text(`-${formatCurrency(cotizacion.descuento)}`, 196, finalY + offset, { align: 'right' });
    offset += 6;
  }

  const esDeliveryAparte = cotizacion.tipo_despacho === 'delivery' && (
    cotizacion.pago_delivery === 'efectivo_aparte' || Boolean(cotizacion.cobro_delivery_al_recibir)
  );
  const costoDelivery = Number(cotizacion.costo_delivery || cotizacion.costo_envio || 0);

  if (costoDelivery > 0) {
    if (esDeliveryAparte) {
      doc.text('Delivery (efectivo a chofer):', rightX, finalY + offset);
      doc.text(formatCurrency(costoDelivery), 196, finalY + offset, { align: 'right' });
      offset += 6;
    } else {
      doc.text('Domicilio / Envío:', rightX, finalY + offset);
      doc.text(formatCurrency(costoDelivery), 196, finalY + offset, { align: 'right' });
      offset += 6;
    }
  }

  // Total Destacado
  doc.setFillColor(...frambuesaColor);
  doc.roundedRect(rightX - 3, finalY + offset - 4, 64, 10, 2, 2, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  
  if (esDeliveryAparte) {
    const totalProd = Math.max(0, cotizacion.subtotal - (cotizacion.descuento || 0));
    doc.text('TOTAL PEDIDO:', rightX, finalY + offset + 2.5);
    doc.text(formatCurrency(totalProd), 194, finalY + offset + 2.5, { align: 'right' });
  } else {
    doc.text('TOTAL:', rightX, finalY + offset + 2.5);
    doc.text(formatCurrency(cotizacion.total), 194, finalY + offset + 2.5, { align: 'right' });
  }

  // Esquema de Pago (Lado Izquierdo)
  const metodoPagoNom = cotizacion.metodo_pago === 'efectivo'
    ? 'Efectivo'
    : cotizacion.metodo_pago === 'tarjeta'
    ? 'Tarjeta'
    : 'Transferencia Bancaria';

  const esContraEntrega = Boolean(cotizacion.cobro_contra_entrega);

  doc.setFillColor(...cremaColor);
  doc.roundedRect(14, finalY - 2, 105, 34, 2, 2, 'F');
  doc.setDrawColor(...trigoColor);
  doc.roundedRect(14, finalY - 2, 105, 34, 2, 2, 'D');

  doc.setTextColor(...chocolateColor);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.text(`CONDICIONES DE PAGO (${metodoPagoNom.toUpperCase()}):`, 18, finalY + 3.5);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(60, 60, 60);

  if (esContraEntrega) {
    if (esDeliveryAparte) {
      const totalProd = Math.max(0, cotizacion.subtotal - (cotizacion.descuento || 0));
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(...verdeColor);
      doc.text('• Modalidad: 100% Contra Entrega (Pedido Pequeño)', 18, finalY + 8.5);
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(60, 60, 60);
      doc.text('• Anticipo previo requerido: RD$ 0.00 (Sin anticipo)', 18, finalY + 13.5);
      doc.text(`• Saldo productos al recibir: ${formatCurrency(totalProd)} por ${metodoPagoNom}`, 18, finalY + 18.5);
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(...frambuesaColor);
      doc.text(`• Delivery: ${formatCurrency(costoDelivery)} (En EFECTIVO APARTE al chofer)`, 18, finalY + 23.5);
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(60, 60, 60);
      doc.text('• Favor confirmar si la dirección y contacto son 100% correctos.', 18, finalY + 28.5);
    } else {
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(...verdeColor);
      doc.text('• Modalidad: 100% Contra Entrega (Pedido Pequeño)', 18, finalY + 8.5);
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(60, 60, 60);
      doc.text('• Anticipo previo requerido: RD$ 0.00 (Sin anticipo)', 18, finalY + 13.5);
      doc.text(`• Saldo total contra entrega: ${formatCurrency(cotizacion.total)} por ${metodoPagoNom}`, 18, finalY + 18.5);
      if (costoDelivery > 0) {
        doc.text(`• Delivery (${formatCurrency(costoDelivery)}) incluido en el total a pagar.`, 18, finalY + 23.5);
      } else {
        doc.text('• Retiro programado en taller con cobro al recibir.', 18, finalY + 23.5);
      }
      doc.text('• Pedidos personalizados requieren mínimo 48h de anticipación.', 18, finalY + 28.5);
    }
  } else if (esDeliveryAparte) {
    const totalProd = Math.max(0, cotizacion.subtotal - (cotizacion.descuento || 0));
    doc.text(`• Anticipo del 50% (Productos): ${formatCurrency(totalProd * 0.5)} por ${metodoPagoNom}`, 18, finalY + 9);
    doc.text(`• Saldo al entregar (50%): ${formatCurrency(totalProd * 0.5)}`, 18, finalY + 14.5);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(...frambuesaColor);
    doc.text(`• Delivery: ${formatCurrency(costoDelivery)} (Se paga en EFECTIVO APARTE al repartidor)`, 18, finalY + 20);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(60, 60, 60);
    doc.text('• Pedidos personalizados requieren mínimo 48h de anticipación.', 18, finalY + 25.5);
    doc.text('• Favor confirmar si la dirección y contacto son 100% correctos.', 18, finalY + 30);
  } else {
    doc.text(`• Anticipo del 50%: ${formatCurrency(cotizacion.total * 0.5)} (por ${metodoPagoNom})`, 18, finalY + 9.5);
    doc.text(`• Saldo contra entrega (50%): ${formatCurrency(cotizacion.total * 0.5)}`, 18, finalY + 15.5);
    if (costoDelivery > 0) {
      doc.text(`• Delivery (${formatCurrency(costoDelivery)}) incluido completo en el pedido.`, 18, finalY + 21);
      doc.text('• Pedidos personalizados requieren mínimo 48h de anticipación.', 18, finalY + 26.5);
    } else {
      doc.text('• Pedidos personalizados requieren mínimo 48h de anticipación.', 18, finalY + 21.5);
      doc.text('• Retiro programado en taller una vez confirmado.', 18, finalY + 26.5);
    }
  }

  // Notas Adicionales
  let postTotalesY = finalY + 34;
  if (cotizacion.notas) {
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(8);
    doc.setTextColor(100, 100, 100);
    doc.text(`Nota: ${cotizacion.notas}`, 14, postTotalesY + 3);
    postTotalesY += 7;
  }

  // Sección Formal: Condiciones de Pago y Política de Reprogramación
  let politicasStartY = postTotalesY + 3;
  // Si no hay suficiente espacio para las políticas (necesitan ~45mm) antes del footer (287mm), añadir nueva página
  if (politicasStartY > 225) {
    doc.addPage();
    politicasStartY = 16;
  }

  // Encabezado de la Sección de Términos
  doc.setFillColor(...cremaColor);
  doc.roundedRect(14, politicasStartY, 182, 6, 1.5, 1.5, 'F');
  doc.setDrawColor(...trigoColor);
  doc.roundedRect(14, politicasStartY, 182, 6, 1.5, 1.5, 'D');

  doc.setTextColor(...chocolateColor);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.text('CONDICIONES DE PAGO Y POLÍTICA DE REPROGRAMACIÓN', 18, politicasStartY + 4.2);

  // Cláusula 1: Confirmación y Reserva
  let currentY = politicasStartY + 10;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.setTextColor(50, 50, 50);
  doc.text('1. Confirmación y Reserva (50%):', 14, currentY);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7);
  doc.setTextColor(80, 80, 80);
  currentY += 3.8;

  if (esContraEntrega) {
    doc.text('• Modalidad 100% Contra Entrega. El pedido se liquida al recibir. Se requiere notificar cualquier cancelación', 14, currentY);
    currentY += 3.2;
    doc.text('  con al menos 24 horas de anticipación para mantener la modalidad de contra entrega habilitada en pedidos futuros.', 14, currentY);
  } else {
    doc.text('• La orden se confirma y entra a programación de taller tras validar el 50% de anticipo. Dicho monto NO es reembolsable en', 14, currentY);
    currentY += 3.2;
    doc.text('  dinero en efectivo debido a la reserva inmediata de cupo artesanal e insumos perecederos. El 50% restante se liquida al entregar.', 14, currentY);
  }

  // Cláusula 2: Escala de Reprogramación
  currentY += 4.5;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.setTextColor(50, 50, 50);
  doc.text('2. Políticas de Cambio de Fecha y Reprogramación:', 14, currentY);

  currentY += 2;
  doc.autoTable({
    startY: currentY,
    margin: { left: 14, right: 14 },
    theme: 'grid',
    head: [['Anticipación Notificada', 'Crédito a Favor', 'Retención / Justificación Operativa']],
    body: [
      ['Con 5 o más días hábiles', '100% Anticipo', 'El 100% pagado se transfiere como crédito para la nueva fecha acordada.'],
      ['De 4 a 2 días hábiles', '10% de Crédito', 'Se retiene el 90% por costos de agenda bloqueada y preparación de insumos.'],
      ['Con 1 día hábil o menos (24h)', '0% (Sin crédito)', 'Retención del 100% en concepto de producción ya iniciada, horneado y gastos operativos.']
    ],
    headStyles: {
      fillColor: chocolateColor,
      textColor: [255, 255, 255],
      fontSize: 7,
      fontStyle: 'bold',
      halign: 'left',
      cellPadding: 2
    },
    styles: {
      font: 'helvetica',
      fontSize: 6.8,
      cellPadding: 2,
      textColor: [60, 60, 60],
      overflow: 'linebreak',
      valign: 'middle'
    },
    columnStyles: {
      0: { cellWidth: 50, fontStyle: 'bold' },
      1: { cellWidth: 32, fontStyle: 'bold', halign: 'center' },
      2: { cellWidth: 100 }
    }
  });

  const tableFinalY = (doc as any).lastAutoTable.finalY + 3;
  doc.setFont('helvetica', 'italic');
  doc.setFontSize(6.5);
  doc.setTextColor(120, 120, 120);
  doc.text('* Las solicitudes de cambio de fecha quedan sujetas a disponibilidad de agenda. El crédito asignado tiene vigencia máxima de 30 días.', 14, tableFinalY);

  // Pie de Página en todas las páginas generadas (con código interno discreto - Opción A)
  const totalPages = (doc as any).internal.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setFillColor(...chocolateColor);
    doc.rect(0, 287, 210, 10, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.text('¡Gracias por elegir la repostería artesanal de Delicias del Valle! Elaborado con ingredientes 100% naturales.', 105, 293, { align: 'center' });

    if (cotizacion.codigo) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(6.3);
      doc.setTextColor(...trigoColor);
      doc.text(cotizacion.codigo, 205, 293, { align: 'right' });
    }
  }

  // Guardar archivo con el nombre del cliente para no exponer el código interno
  const clienteCotSlug = formatSafePdfClientName(cotizacion.cliente_nombre);
  descargarPdfSeguro(doc, `Cotizacion_${clienteCotSlug}_Delicias_del_Valle.pdf`);
}

/**
 * Genera y descarga un PDF profesional de Factura / Recibo de Pedido
 */
export function generarPdfPedido(pedido: Pedido): void {
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
  });

  const chocolateColor: [number, number, number] = [93, 64, 55];
  const frambuesaColor: [number, number, number] = [233, 30, 99];
  const trigoColor: [number, number, number] = [197, 160, 118];
  const cremaColor: [number, number, number] = [253, 244, 224];
  const verdeColor: [number, number, number] = [16, 122, 64];

  // Encabezado superior con barra frambuesa (mismo estilo limpio que Cotizaciones)
  doc.setFillColor(...frambuesaColor);
  doc.rect(0, 0, 210, 8, 'F');

  // Membrete con Logo Oficial
  try {
    doc.addImage(LOGO_DELICIAS_BASE64, 'JPEG', 14, 12, 28, 28);
  } catch (err) {
    console.error('Error insertando logo en pedido:', err);
  }

  doc.setTextColor(...chocolateColor);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(20);
  doc.text('DELICIAS DEL VALLE', 46, 21);

  doc.setFontSize(10);
  doc.setFont('helvetica', 'italic');
  doc.setTextColor(...trigoColor);
  doc.text('Pastelería y Panadería Artesanal', 46, 27);

  doc.setFont('helvetica', 'normal');
  doc.setTextColor(100, 100, 100);
  doc.setFontSize(9);
  doc.text('Tel / WhatsApp: +1 (849) 522-9264', 46, 33);
  doc.text('Instagram: @deliciasdelvallerd', 46, 38);

  // Recuadro Factura (mismo formato elegante que Cotizaciones)
  doc.setFillColor(...cremaColor);
  doc.roundedRect(130, 14, 66, 28, 3, 3, 'F');
  doc.setDrawColor(...trigoColor);
  doc.roundedRect(130, 14, 66, 28, 3, 3, 'D');

  doc.setTextColor(...frambuesaColor);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.text('FACTURA', 135, 22.5);

  doc.setFont('helvetica', 'normal');
  doc.setTextColor(...chocolateColor);
  doc.setFontSize(9);
  doc.text(`Fecha: ${formatDate(pedido.fecha_pedido)}`, 135, 29.5);
  doc.text(`Entrega: ${formatDate(pedido.fecha_entrega)}`, 135, 36);

  // Línea divisoria
  doc.setDrawColor(...trigoColor);
  doc.setLineWidth(0.5);
  doc.line(14, 46, 196, 46);

  // Datos del Cliente (Columna Izquierda)
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(...chocolateColor);
  doc.text('CLIENTE & CONTACTO', 14, 52);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(60, 60, 60);
  doc.text(`Cliente: ${pedido.cliente_nombre}`, 14, 57);
  doc.text(`Teléfono: ${pedido.cliente_telefono}`, 14, 62);
  if (pedido.cliente_email) {
    doc.text(`Email: ${pedido.cliente_email}`, 14, 67);
  }

  // Datos de Logística & Entrega (Columna Derecha)
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(...chocolateColor);
  doc.text('LOGÍSTICA & ENTREGA', 110, 52);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(60, 60, 60);
  doc.text(`Fecha Entrega: ${formatDate(pedido.fecha_entrega)} - ${pedido.hora_entrega}`, 110, 57);

  const esDelivery =
    pedido.tipo_entrega === 'domicilio' ||
    pedido.tipo_despacho === 'delivery' ||
    Boolean(pedido.direccion_entrega && pedido.direccion_entrega.trim().length > 3);

  let tableStartY = 74;

  if (esDelivery) {
    doc.text('Modalidad:', 110, 62);
    try {
      doc.addImage(ICON_DELIVERY_PNG, 'PNG', 127, 58.2, 4.5, 4.5);
    } catch (e) {
      console.error('Error insertando icono delivery en pedido:', e);
    }
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(...frambuesaColor);
    doc.text('Envío a Domicilio', 133, 62);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(60, 60, 60);

    const dir = pedido.direccion_entrega || 'Dirección acordada';
    const dirCorta = dir.length > 44 ? dir.substring(0, 42) + '...' : dir;
    doc.text(`Dirección: ${dirCorta}`, 110, 67);

    if (pedido.punto_referencia) {
      const refCorta =
        pedido.punto_referencia.length > 44
          ? pedido.punto_referencia.substring(0, 42) + '...'
          : pedido.punto_referencia;
      doc.text(`Ref: ${refCorta}`, 110, 72);
      tableStartY = 78;
    }
  } else {
    doc.text('Modalidad:', 110, 62);
    try {
      doc.addImage(ICON_STORE_PNG, 'PNG', 127, 58.2, 4.5, 4.5);
    } catch (e) {
      console.error('Error insertando icono taller en pedido:', e);
    }
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(...chocolateColor);
    doc.text('Retiro en Taller', 133, 62);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(60, 60, 60);
    doc.text('Ubicación: Taller Delicias del Valle', 110, 67);
    tableStartY = 74;
  }

  if (pedido.cliente_email && tableStartY < 74) {
    tableStartY = 74;
  }

  // Concepto / Descripción general (igual que en Cotizaciones)
  if (pedido.descripcion) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(...chocolateColor);
    doc.text(`Concepto / Descripción: ${pedido.descripcion.substring(0, 90)}`, 14, tableStartY + 2);
    tableStartY += 6;
  }

  // Tabla de Productos (Mismo formato simplificado y limpio que Cotizaciones, sin variables internas)
  const tableData = pedido.items.map((item, index) => {
    let descripcion = '';
    const rawClean = (item.extras_texto || '').replace(/<!--costo_meta:.*?-->/g, '').trim();
    const isExtra =
      item.es_extra ||
      (!item.receta_id &&
        (Boolean(item.tamano_porciones?.toLowerCase().includes('extra')) ||
          rawClean.toLowerCase() === 'extra de la orden'));

    if (isExtra) {
      descripcion = `[EXTRA DE LA ORDEN] ${item.receta_nombre}`;
      if (item.dedicatoria) {
        descripcion += `\n• Detalle / Dedicatoria: "${item.dedicatoria}"`;
      }
    } else {
      const { empaque, extrasLimpias } = parseCleanPedidoExtras(item.extras_texto, item.empaque);

      descripcion = `${item.receta_nombre}\n• Tamaño: ${formatDisplayTamano(item.tamano_porciones)}`;
      if (
        item.masa_base &&
        !item.masa_base.toLowerCase().startsWith('ningun') &&
        !item.masa_base.toLowerCase().startsWith('no aplica')
      ) {
        descripcion += ` | Masa: ${item.masa_base}`;
      }
      if (
        item.relleno &&
        !item.relleno.toLowerCase().startsWith('ningun') &&
        !item.relleno.toLowerCase().startsWith('no aplica')
      ) {
        descripcion += ` | Relleno: ${item.relleno}`;
      }

      const hasDecoracion =
        Boolean(item.decoracion) &&
        !item.decoracion!.toLowerCase().startsWith('ningun') &&
        !item.decoracion!.toLowerCase().startsWith('no aplica');

      if (hasDecoracion) {
        descripcion += `\n• Decoración: ${item.decoracion}`;
        if (empaque) {
          descripcion += ` | Empaque: ${empaque}`;
        }
      } else if (empaque) {
        descripcion += `\n• Empaque: ${empaque}`;
      }

      if (item.dedicatoria) descripcion += `\n• Dedicatoria: "${item.dedicatoria}"`;
      if (extrasLimpias) {
        descripcion += `\n• Extras: ${extrasLimpias}`;
      }
    }

    return [
      (index + 1).toString(),
      descripcion,
      item.cantidad.toString(),
      formatCurrency(item.precio_unitario),
      formatCurrency(item.subtotal),
    ];
  });

  doc.autoTable({
    startY: tableStartY,
    head: [['#', 'Descripción y Especificaciones', 'Cant.', 'Precio Unit.', 'Subtotal']],
    body: tableData,
    theme: 'grid',
    headStyles: {
      fillColor: chocolateColor,
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: 9,
      halign: 'center',
    },
    bodyStyles: {
      fontSize: 8.5,
      textColor: [50, 50, 50],
      cellPadding: 3,
    },
    columnStyles: {
      0: { halign: 'center', cellWidth: 10 },
      1: { cellWidth: 105 },
      2: { halign: 'center', cellWidth: 15 },
      3: { halign: 'right', cellWidth: 26 },
      4: { halign: 'right', cellWidth: 26 },
    },
    alternateRowStyles: {
      fillColor: [253, 251, 247],
    },
  });

  const finalY = (doc as any).lastAutoTable.finalY + 8;

  // Resumen de Totales (Lado Derecho)
  const rightX = 135;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(80, 80, 80);

  doc.text('Subtotal:', rightX, finalY);
  doc.text(formatCurrency(pedido.subtotal), 196, finalY, { align: 'right' });

  let offset = 6;
  const costoDelivery = Number(pedido.costo_delivery || pedido.costo_envio || 0);

  if (costoDelivery > 0) {
    if (pedido.cobro_delivery_al_recibir) {
      doc.text('Delivery (a chofer):', rightX, finalY + offset);
      doc.text(formatCurrency(costoDelivery), 196, finalY + offset, { align: 'right' });
      offset += 6;
    } else {
      doc.text('Delivery / Envío:', rightX, finalY + offset);
      doc.text(formatCurrency(costoDelivery), 196, finalY + offset, { align: 'right' });
      offset += 6;
    }
  }

  // Total Destacado en tarjeta frambuesa
  doc.setFillColor(...frambuesaColor);
  doc.roundedRect(rightX - 3, finalY + offset - 4, 64, 10, 2, 2, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.text('TOTAL FACTURA:', rightX, finalY + offset + 2.5);
  doc.text(formatCurrency(pedido.total), 194, finalY + offset + 2.5, { align: 'right' });

  // Estado de Pagos y Saldo (Lado Izquierdo)
  doc.setFillColor(...cremaColor);
  doc.roundedRect(14, finalY - 2, 105, 34, 2, 2, 'F');
  doc.setDrawColor(...trigoColor);
  doc.roundedRect(14, finalY - 2, 105, 34, 2, 2, 'D');

  doc.setTextColor(...chocolateColor);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.text('REGISTRO DE PAGOS Y BALANCE:', 18, finalY + 3.5);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(60, 60, 60);
  doc.text(`• Total Facturado: ${formatCurrency(pedido.total)}`, 18, finalY + 9);
  doc.text(`• Anticipo Recibido: ${formatCurrency(pedido.anticipo_pagado)}`, 18, finalY + 14.5);

  doc.setFont('helvetica', 'bold');
  if (pedido.saldo_pendiente > 0) {
    doc.setTextColor(...frambuesaColor);
    doc.text(`• SALDO PENDIENTE: ${formatCurrency(pedido.saldo_pendiente)}`, 18, finalY + 20.5);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(60, 60, 60);
    if (pedido.cobro_delivery_al_recibir && costoDelivery > 0) {
      doc.text(
        `• Chofer debe cobrar flete (${formatCurrency(costoDelivery)}) en efectivo al entregar.`,
        18,
        finalY + 26
      );
    } else {
      doc.text('• Saldo a liquidar contra entrega al momento de recibir.', 18, finalY + 26);
    }
    doc.text('• Conservar el pastel en refrigeración hasta el consumo.', 18, finalY + 30.5);
  } else {
    doc.setTextColor(...verdeColor);
    doc.text('• ESTADO: ¡PAGADO TOTALMENTE 100%! ✓', 18, finalY + 20.5);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(60, 60, 60);
    if (pedido.cobro_delivery_al_recibir && costoDelivery > 0) {
      doc.text(
        `• Chofer debe cobrar flete (${formatCurrency(costoDelivery)}) en efectivo al entregar.`,
        18,
        finalY + 26
      );
    } else {
      doc.text('• Factura saldada en su totalidad.', 18, finalY + 26);
    }
    doc.text('• Conservar el pastel en refrigeración hasta el consumo.', 18, finalY + 30.5);
  }

  // Footer en todas las páginas con código interno discreto (Opción A)
  const totalPages = (doc as any).internal.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setFillColor(...chocolateColor);
    doc.rect(0, 287, 210, 10, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.text(
      'Delicias del Valle | Calidad Artesanal en Cada Bocado • Comprobante Oficial de Pedido',
      105,
      293,
      { align: 'center' }
    );

    if (pedido.numero_factura) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(6.3);
      doc.setTextColor(...trigoColor);
      doc.text(pedido.numero_factura, 205, 293, { align: 'right' });
    }
  }

  const clientePedSlug = formatSafePdfClientName(pedido.cliente_nombre);
  descargarPdfSeguro(doc, `Factura_${clientePedSlug}_Delicias_del_Valle.pdf`);
}
