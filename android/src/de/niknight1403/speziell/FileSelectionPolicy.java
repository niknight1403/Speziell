package de.niknight1403.speziell;

import java.util.ArrayList;
import java.util.EnumSet;
import java.util.List;
import java.util.Locale;

/** Fixed file classes only. JSON is accepted exclusively when the page asks for JSON. */
public final class FileSelectionPolicy {
    public enum Kind { IMAGE, PDF, JSON, MP4 }
    private FileSelectionPolicy() {}
    public static EnumSet<Kind> accepted(String[] acceptTypes) {
        EnumSet<Kind> result=EnumSet.noneOf(Kind.class);
        boolean specified=false;
        if(acceptTypes!=null) for(String entry:acceptTypes) {
            if(entry==null) continue;
            for(String raw:entry.split(",")) {
                String s=raw.trim().toLowerCase(Locale.ROOT);
                if(s.isEmpty() || s.equals("*/*")) continue;
                specified=true;
                if(s.startsWith("image/") || s.equals(".jpg") || s.equals(".jpeg") || s.equals(".png") || s.equals(".webp")) result.add(Kind.IMAGE);
                if(s.equals("video/mp4") || s.equals(".mp4")) result.add(Kind.MP4);
                if(s.equals("application/pdf") || s.equals(".pdf")) result.add(Kind.PDF);
                if(s.equals("application/json") || s.equals("text/json") || s.equals(".json")) result.add(Kind.JSON);
            }
        }
        // Preserve the existing generic image/PDF chooser, never generic JSON.
        if(!specified) result.addAll(EnumSet.of(Kind.IMAGE,Kind.PDF));
        return result;
    }
    public static String[] mimeTypes(EnumSet<Kind> kinds) {
        List<String> types=new ArrayList<>();
        if(kinds.contains(Kind.IMAGE)) types.add("image/*");
        if(kinds.contains(Kind.MP4)) { types.add("video/mp4"); if(!kinds.contains(Kind.JSON)) types.add("application/octet-stream"); }
        if(kinds.contains(Kind.PDF)) types.add("application/pdf");
        if(kinds.contains(Kind.JSON)) {
            types.add("application/json");
            types.add("text/json");
            // Some Android document providers report JSON as generic data.
            // These fallback classes still require a .json display name below.
            types.add("text/plain");
            types.add("application/octet-stream");
        }
        return types.toArray(new String[0]);
    }
    public static boolean allowedResult(EnumSet<Kind> kinds,String mime,String displayName) {
        if(kinds==null || kinds.isEmpty()) return false;
        String t=mime==null?"":mime.toLowerCase(Locale.ROOT);
        if(kinds.contains(Kind.IMAGE) && t.startsWith("image/")) return true;
        String name=displayName==null?"":displayName.trim().toLowerCase(Locale.ROOT);
        if(kinds.contains(Kind.MP4) && (t.equals("video/mp4") || ((t.isEmpty()||t.equals("application/octet-stream"))&&name.endsWith(".mp4")&&name.length()>4))) return true;
        if(kinds.contains(Kind.PDF) && t.equals("application/pdf")) return true;
        if(!kinds.contains(Kind.JSON)) return false;
        if(t.equals("application/json")||t.equals("text/json")) return true;
        return (t.isEmpty()||t.equals("text/plain")||t.equals("application/octet-stream")) && name.endsWith(".json") && name.length()>5;
    }
}
