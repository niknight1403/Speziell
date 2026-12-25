package de.niknight1403.speziell;
public class OriginPolicyTest {
 public static void main(String[] args) {
  String base=OriginPolicy.ORIGIN;
  for(String good:new String[]{base,base+"/studio",base+":443/anfrage",base.toUpperCase()+"/"}) if(!OriginPolicy.allowed(good))throw new AssertionError(good);
  for(String bad:new String[]{null,"", "http://"+OriginPolicy.HOST,base+".evil.invalid",base+"@evil.invalid",base+":444/", "https://user@"+OriginPolicy.HOST,"file:///etc/passwd","javascript:alert(1)","https://"+OriginPolicy.HOST+"/"+"a".repeat(9000)}) if(OriginPolicy.allowed(bad))throw new AssertionError("accepted unsafe origin");
  System.out.println("PASS exact HTTPS origin and negative cases");
 }
}
