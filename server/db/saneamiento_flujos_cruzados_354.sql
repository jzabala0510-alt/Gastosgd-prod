-- ============================================================================
-- Saneamiento 2026-12-03: flujos viejos "cruzados" con gastos nuevos (tienda 354)
-- ----------------------------------------------------------------------------
-- En ICG, las series WNCG/WNCB de la tienda 354 volvieron a usar números que ya
-- existían (los gastos viejos de sep/oct desaparecieron de FACTURASCOMPRA y desde
-- el 24/11 se registran gastos nuevos con esos mismos números). Como GastosGD
-- reconoce el gasto solo por tienda+serie+número+N, los gastos nuevos heredaron
-- el flujo viejo (historial, soportes, PAGADO).
--
-- Esto DESVINCULA esos flujos viejos: no borra nada. Les cambia el número por
-- -IdFlujo (un número que ICG nunca tiene), así el gasto nuevo arranca limpio en
-- Pendiente Analista y el flujo viejo queda guardado con su historial y soportes.
-- Antes se copia todo a una tabla de respaldo con el número original.
--
-- Correr en GASTOSGD. Paso 1 es solo lectura; revisar antes de correr el paso 2.
-- ============================================================================

-- ── Paso 1 (solo lectura): qué flujos se desvinculan ─────────────────────────
SELECT ff.IdFlujo, ff.CodTienda, ff.NumSerie, ff.NumFactura, ff.N, ff.Estado,
       ff.FechaCreacion AS FlujoCreado, f.FECHA AS FechaGastoICG,
       f.CODPROVEEDOR, f.SUFACTURA, f.TOTALNETO
FROM dbo.GD_FacturaFlujo ff
JOIN [ADIDAS].dbo.FACTURASCOMPRA f
  ON f.ENLACE_EMPRESA = ff.CodTienda
 AND f.NUMSERIE = ff.NumSerie COLLATE DATABASE_DEFAULT
 AND f.NUMFACTURA = ff.NumFactura
 AND f.N = ff.N COLLATE DATABASE_DEFAULT
WHERE ff.CodTienda = 354
  AND ff.FechaCreacion < '2026-11-24'     -- flujo de antes del reinicio de numeración
  AND f.FECHA >= '2026-11-24'             -- pero el gasto que hoy tiene ese número es nuevo
ORDER BY ff.NumSerie, ff.NumFactura;

/* ── Paso 2: desvincular (quitar este comentario para correrlo) ──────────────
SET XACT_ABORT ON;
BEGIN TRAN;

IF OBJECT_ID('dbo.GD_FacturaFlujo_Desvinculado','U') IS NULL
  CREATE TABLE dbo.GD_FacturaFlujo_Desvinculado (
    IdFlujo INT NOT NULL PRIMARY KEY, CodTienda INT NOT NULL, NumSerie NVARCHAR(10) NOT NULL,
    NumFacturaOriginal INT NOT NULL, N NCHAR(1) NOT NULL, Estado NVARCHAR(20) NOT NULL,
    FlujoCreado DATETIME NOT NULL, Motivo NVARCHAR(300) NOT NULL,
    FechaDesvinculado DATETIME NOT NULL DEFAULT (GETDATE()));

DECLARE @ids TABLE (IdFlujo INT PRIMARY KEY);
INSERT INTO @ids (IdFlujo)
SELECT ff.IdFlujo
FROM dbo.GD_FacturaFlujo ff
JOIN [ADIDAS].dbo.FACTURASCOMPRA f
  ON f.ENLACE_EMPRESA = ff.CodTienda
 AND f.NUMSERIE = ff.NumSerie COLLATE DATABASE_DEFAULT
 AND f.NUMFACTURA = ff.NumFactura
 AND f.N = ff.N COLLATE DATABASE_DEFAULT
WHERE ff.CodTienda = 354 AND ff.FechaCreacion < '2026-11-24' AND f.FECHA >= '2026-11-24';

INSERT INTO dbo.GD_FacturaFlujo_Desvinculado (IdFlujo, CodTienda, NumSerie, NumFacturaOriginal, N, Estado, FlujoCreado, Motivo)
SELECT ff.IdFlujo, ff.CodTienda, ff.NumSerie, ff.NumFactura, ff.N, ff.Estado, ff.FechaCreacion,
       N'ICG reutilizó el número (serie reiniciada en la tienda 354, nov-2026)'
FROM dbo.GD_FacturaFlujo ff JOIN @ids i ON i.IdFlujo = ff.IdFlujo;

UPDATE ff SET NumFactura = -ff.IdFlujo
FROM dbo.GD_FacturaFlujo ff JOIN @ids i ON i.IdFlujo = ff.IdFlujo;

SELECT COUNT(*) AS Desvinculados FROM @ids;
COMMIT TRAN;
-- Para ver lo desvinculado: SELECT * FROM dbo.GD_FacturaFlujo_Desvinculado;
*/
