package com.knowledgehub.document.application;

import com.knowledgehub.document.domain.DocumentContentRejectedException;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Locale;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

/**
 * Server-side content inspection (P1.2 §4.1 step 6–8, §4.2): signature and
 * container structure detection, ZIP/Office expansion limits, text encoding
 * sanity and HTML safety classification.
 *
 * <p>MIME is a hint; content inspection is authoritative. The caller passes a
 * bounded temp file produced while streaming/hashing — buffers are fixed-size,
 * never the whole document.</p>
 */
public final class DocumentContentInspector {

    public static final int ZIP_MAX_ENTRIES = 512;
    public static final long ZIP_MAX_EXPANDED_BYTES = 512L * 1024 * 1024;
    public static final double ZIP_MAX_COMPRESSION_RATIO = 100d;
    public static final long MAX_PDF_PROBE_BYTES = 8L * 1024 * 1024;

    private DocumentContentInspector() {
    }

    public static String inspectAndDetectMediaType(String extension, Path file) throws IOException {
        String ext = extension.toLowerCase(Locale.ROOT);
        byte[] header = readHeader(file, 16);
        return switch (ext) {
            case "pdf" -> inspectPdf(file, header);
            case "docx" -> inspectOfficeContainer(file, "word/document.xml",
                    "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
            case "pptx" -> inspectOfficeContainer(file, "ppt/presentation.xml",
                    "application/vnd.openxmlformats-officedocument.presentationml.presentation");
            case "xlsx" -> inspectOfficeContainer(file, "xl/workbook.xml",
                    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
            case "txt" -> inspectPlainText(file, "text/plain");
            case "md", "markdown" -> inspectPlainText(file, "text/markdown");
            case "html", "htm" -> inspectHtml(file);
            default -> throw new DocumentContentRejectedException("Unsupported file type ." + ext);
        };
    }

    /** PDF: `%PDF-` signature, bounded encryption/structure probe. */
    private static String inspectPdf(Path file, byte[] header) throws IOException {
        if (!startsWith(header, new byte[] {'%', 'P', 'D', 'F', '-'})) {
            throw new DocumentContentRejectedException("File content does not match .pdf signature");
        }
        try (InputStream in = Files.newInputStream(file)) {
            byte[] probe = in.readNBytes((int) Math.min(Files.size(file), MAX_PDF_PROBE_BYTES));
            String ascii = new String(probe, StandardCharsets.ISO_8859_1);
            if (ascii.contains("/Encrypt")) {
                throw new DocumentContentRejectedException("Encrypted PDF files are not supported");
            }
            if (!ascii.contains("/Type") && !ascii.contains("%%EOF")) {
                throw new DocumentContentRejectedException("PDF structure is not recognized");
            }
        }
        return "application/pdf";
    }

    /** DOCX/PPTX/XLSX: ZIP container, expected part present, bomb limits enforced. */
    private static String inspectOfficeContainer(Path file, String expectedEntry, String mediaType)
            throws IOException {
        byte[] header = readHeader(file, 4);
        if (!startsWith(header, new byte[] {'P', 'K', 3, 4})) {
            throw new DocumentContentRejectedException("File content does not match Office container signature");
        }
        int entries = 0;
        long expanded = 0;
        boolean foundExpected = false;
        try (ZipInputStream zip = new ZipInputStream(Files.newInputStream(file))) {
            ZipEntry entry;
            byte[] buffer = new byte[16 * 1024];
            while ((entry = zip.getNextEntry()) != null) {
                entries++;
                if (entries > ZIP_MAX_ENTRIES) {
                    throw new DocumentContentRejectedException("Office container has too many entries");
                }
                String name = entry.getName();
                if (name == null || name.contains("..") || name.startsWith("/") || name.contains("\\")) {
                    throw new DocumentContentRejectedException("Office container contains an invalid entry path");
                }
                if (name.toLowerCase(Locale.ROOT).contains("vbaproject")) {
                    throw new DocumentContentRejectedException("Macro-enabled Office documents are not supported");
                }
                long entryBytes = 0;
                if (!entry.isDirectory()) {
                    int read;
                    while ((read = zip.read(buffer)) >= 0) {
                        entryBytes += read;
                        expanded += read;
                        if (expanded > ZIP_MAX_EXPANDED_BYTES) {
                            throw new DocumentContentRejectedException("Office container expands beyond the size limit");
                        }
                    }
                }
                if (expectedEntry.equalsIgnoreCase(name)) {
                    foundExpected = true;
                }
                long compressed = Math.max(entry.getCompressedSize(), 1);
                if (entryBytes > 0 && (double) entryBytes / compressed > ZIP_MAX_COMPRESSION_RATIO
                        && entryBytes > 10L * 1024 * 1024) {
                    throw new DocumentContentRejectedException("Office container compression ratio is suspicious");
                }
                zip.closeEntry();
            }
        }
        if (!foundExpected) {
            throw new DocumentContentRejectedException("Office container is missing the expected main part");
        }
        return mediaType;
    }

    /** Plain text: non-empty and must not contain NUL bytes in the probe. */
    private static String inspectPlainText(Path file, String mediaType) throws IOException {
        try (InputStream in = Files.newInputStream(file)) {
            byte[] probe = in.readNBytes(4096);
            if (probe.length == 0) {
                throw new DocumentContentRejectedException("File is empty");
            }
            for (byte b : probe) {
                if (b == 0) {
                    throw new DocumentContentRejectedException("Text file contains binary data");
                }
            }
        }
        return mediaType;
    }

    /** HTML: validated as text, classified as untrusted active content. */
    private static String inspectHtml(Path file) throws IOException {
        inspectPlainText(file, "text/plain");
        return "text/html";
    }

    /** True when the media type is active content that must not render inline in app origin. */
    public static boolean isActiveContent(String mediaType) {
        if (mediaType == null) {
            return false;
        }
        String type = mediaType.toLowerCase(Locale.ROOT);
        return type.startsWith("text/html") || type.contains("xml") || type.contains("svg");
    }

    public static boolean startsWith(byte[] header, byte[] prefix) {
        if (header == null || header.length < prefix.length) {
            return false;
        }
        for (int i = 0; i < prefix.length; i++) {
            if (header[i] != prefix[i]) {
                return false;
            }
        }
        return true;
    }

    private static byte[] readHeader(Path file, int count) throws IOException {
        try (InputStream in = Files.newInputStream(file)) {
            return in.readNBytes(count);
        }
    }
}