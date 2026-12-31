import {mkdirSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {writeRecord} from './server-info.js';

// The hook and the pet share only the switch and a shutdown timestamp.
export class AutoStart {
  private readonly file:string;
  enabled=true;
  constructor(private dir:string){
    this.file=join(dir,'auto-start.json');
    try{this.enabled=JSON.parse(readFileSync(this.file,'utf8')).enabled===true;}
    catch(error){this.enabled=(error as NodeJS.ErrnoException).code==='ENOENT';}
  }
  toggle(){
    mkdirSync(this.dir,{recursive:true});
    writeRecord(this.file,{enabled:!this.enabled});
    this.enabled=!this.enabled;
  }
  quit(now=Date.now()){
    mkdirSync(this.dir,{recursive:true});
    writeRecord(join(this.dir,'last-quit.json'),{at:now});
  }
}
