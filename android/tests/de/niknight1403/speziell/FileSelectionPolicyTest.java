package de.niknight1403.speziell;

import java.util.EnumSet;
import java.util.Arrays;

public final class FileSelectionPolicyTest {
    private static void check(boolean value,String name){if(!value)throw new AssertionError(name);}
    public static void main(String[] args) {
        EnumSet<FileSelectionPolicy.Kind> pieces=FileSelectionPolicy.accepted(new String[]{"image/jpeg,image/png,image/webp"});
        check(pieces.equals(EnumSet.of(FileSelectionPolicy.Kind.IMAGE)),"Unikate gallery accepts images only");
        check(FileSelectionPolicy.allowedResult(pieces,"image/webp","unikat.webp"),"gallery WebP");
        check(!FileSelectionPolicy.allowedResult(pieces,"application/pdf","unikat.jpg"),"gallery rejects disguised PDF");
        EnumSet<FileSelectionPolicy.Kind> generic=FileSelectionPolicy.accepted(new String[] {""});
        check(generic.contains(FileSelectionPolicy.Kind.IMAGE)&&generic.contains(FileSelectionPolicy.Kind.PDF),"legacy image/PDF");
        check(!generic.contains(FileSelectionPolicy.Kind.JSON),"generic JSON forbidden");
        EnumSet<FileSelectionPolicy.Kind> json=FileSelectionPolicy.accepted(new String[] {"application/json,.json"});
        check(json.equals(EnumSet.of(FileSelectionPolicy.Kind.JSON)),"explicit pilot JSON only");
        check(Arrays.asList(FileSelectionPolicy.mimeTypes(json)).contains("application/json"),"JSON picker MIME");
        check(FileSelectionPolicy.allowedResult(json,"application/json","list"),"provider JSON");
        check(FileSelectionPolicy.allowedResult(json,"text/plain","Pilot.JSON"),"fallback named JSON");
        check(FileSelectionPolicy.allowedResult(json,"application/octet-stream","pilot.json"),"generic named JSON");
        check(!FileSelectionPolicy.allowedResult(json,"text/plain","pilot.txt"),"arbitrary text rejected");
        check(!FileSelectionPolicy.allowedResult(json,"application/pdf","pilot.json"),"wrong MIME rejected");
        check(!FileSelectionPolicy.allowedResult(generic,"application/json","pilot.json"),"JSON not generic");
        check(FileSelectionPolicy.allowedResult(generic,"image/jpeg","picture.jpg"),"image preserved");
        check(FileSelectionPolicy.allowedResult(generic,"application/pdf","proof.pdf"),"PDF preserved");
        check(FileSelectionPolicy.accepted(new String[]{"application/x-msdownload"}).isEmpty(),"unsupported types rejected");
        EnumSet<FileSelectionPolicy.Kind> video=FileSelectionPolicy.accepted(new String[]{"image/*,video/mp4"});
        check(video.equals(EnumSet.of(FileSelectionPolicy.Kind.IMAGE,FileSelectionPolicy.Kind.MP4)),"explicit image/MP4 only");
        check(Arrays.asList(FileSelectionPolicy.mimeTypes(video)).contains("video/mp4"),"MP4 picker MIME");
        check(FileSelectionPolicy.allowedResult(video,"video/mp4","demo.mp4"),"MP4 accepted");
        check(!FileSelectionPolicy.allowedResult(video,"video/webm","demo.mp4"),"wrong video MIME rejected");
        check(FileSelectionPolicy.allowedResult(video,"application/octet-stream","demo.MP4"),"generic named MP4 accepted for explicit request");
        check(FileSelectionPolicy.allowedResult(video,"","demo.mp4"),"unnamed provider MIME permits named MP4");
        check(!FileSelectionPolicy.allowedResult(video,"application/octet-stream","demo.zip"),"arbitrary octet stream rejected");
        check(!FileSelectionPolicy.allowedResult(video,"text/plain","demo.mp4"),"wrong declared MIME rejected");
        check(!FileSelectionPolicy.allowedResult(generic,"application/octet-stream","demo.mp4"),"generic picker cannot select video");
        check(!FileSelectionPolicy.allowedResult(generic,"video/mp4","demo.mp4"),"generic video rejected");
        check(FileSelectionPolicy.accepted(new String[]{"video/*"}).isEmpty(),"arbitrary video type rejected");
        System.out.println("PASS FileSelectionPolicy image/PDF preserved, explicit JSON, rejected unexpected content.");
    }
}
