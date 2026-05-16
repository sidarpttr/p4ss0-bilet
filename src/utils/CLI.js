const readline = require('readline');

class CLI {
    constructor() {
        this.rl = readline.createInterface({
            input: process.stdin,
            output: process.stdout
        });
    }

    ask(query) {
        return new Promise(resolve => this.rl.question(query, resolve));
    }

    close() {
        this.rl.close();
    }
    
    log(msg) {
        console.log(msg);
    }
    
    error(msg) {
        console.error(msg);
    }
}

module.exports = CLI;
