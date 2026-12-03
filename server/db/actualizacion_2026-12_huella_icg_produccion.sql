/* =============================================================================
   GastosGD · Actualización diciembre 2026: huella del gasto de ICG
   Correr en SSMS sobre la BD de la app (GASTOSGD).
   IMPORTANTE: correr ANTES el saneamiento de la tienda 354
   (saneamiento_flujos_cruzados_354.sql). Si no, a esos flujos se les guardaría la
   huella del gasto nuevo y no se podrían separar solos.
   Se puede correr más de una vez: cada bloque revisa si ya está aplicado.

     6m. GD_FacturaFlujo.IcgFecha / IcgCodProveedor / IcgSuFactura: "huella" del gasto
         de ICG al que pertenece el flujo. Si ICG vuelve a usar el número para otro
         gasto, el seguimiento de ICG lo detecta y separa el flujo viejo.
         Tabla GD_FacturaFlujo_Desvinculado: registro de los flujos separados, con su
         número original.

   No borra ni modifica datos existentes. Estos mismos bloques están en
   migracion_servidor.sql (6m).
   ============================================================================= */
USE GASTOSGD;
GO

IF COL_LENGTH('dbo.GD_FacturaFlujo', 'IcgFecha') IS NULL
BEGIN
    ALTER TABLE dbo.GD_FacturaFlujo ADD
        IcgFecha        DATE          NULL,   -- FACTURASCOMPRA.FECHA
        IcgCodProveedor INT           NULL,   -- FACTURASCOMPRA.CODPROVEEDOR
        IcgSuFactura    NVARCHAR(100) NULL;   -- FACTURASCOMPRA.SUFACTURA
    PRINT '✅ Columnas de huella de ICG agregadas a GD_FacturaFlujo.';
END
GO

IF OBJECT_ID('dbo.GD_FacturaFlujo_Desvinculado', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.GD_FacturaFlujo_Desvinculado (
        IdFlujo            INT           NOT NULL PRIMARY KEY,
        CodTienda          INT           NOT NULL,
        NumSerie           NVARCHAR(10)  NOT NULL,
        NumFacturaOriginal INT           NOT NULL,
        N                  NCHAR(1)      NOT NULL,
        Estado             NVARCHAR(20)  NOT NULL,
        FlujoCreado        DATETIME      NOT NULL,
        Motivo             NVARCHAR(300) NOT NULL,
        FechaDesvinculado  DATETIME      NOT NULL DEFAULT (GETDATE())
    );
    PRINT '✅ Tabla GD_FacturaFlujo_Desvinculado creada.';
END
GO

PRINT '✅ Actualización diciembre 2026 (huella de ICG): base de datos lista.';
GO
