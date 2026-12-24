# Trama — Editor de diagramas y recorridos open-source

Editor de diagramas técnicos y recorridos ecuestres a escala (React + TypeScript + Vite + SVG) inspirado en Microsoft Visio.

## Características
- Cinta de opciones estilo Visio (**Archivo**, **Inicio**, **Insertar**, **Dibujar**, **Diseño**, **Datos**, **Vista**) con grupos completos en **Inicio** (Portapapeles + Copiar formato, Fuente, Párrafo, Herramientas geométricas + Bézier, Estilos de forma, Organizar, Edición + Capas).
- **Curvas Bézier encadenadas con edición independiente por tramo** (arrastrar el segmento entre dos nodos curva solo ese tramo sin deformar los contiguos) y **medición en vivo por tramo y total (`Σ`)** en `m`, `cm`, `mm`, `ft`, `in` con reglas y cuadrícula a escala.
- Ventana editable **"Tamaño y posición"** estilo Visio (abajo a la izquierda): edita `X/Y de inicio`, `X/Y de fin`, `Largo`, `Ángulo (grad)` y `Alto` para líneas/curvas 1D, o `X`, `Y`, `Ancho`, `Alto`, `Ángulo` y `Marcador` para formas 2D.
- Exportación a **SVG**, **PNG**, **PDF**, **CSV** (tabla de tramos y distancias) y **JSON**.

## Uso en local (portátil / cualquier PC)
```bash
ELECTRON_SKIP_BINARY_DOWNLOAD=1 npm install
npm run dev
```
Abre `http://localhost:5173` en el navegador.
