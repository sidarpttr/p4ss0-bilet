class CommandRegistry {
    constructor() {
        this.commands = new Map();
        this.aliases = new Map();
    }

    /**
     * @param {Object} cmd - { name, aliases, description, usage, execute(args, ctx) }
     */
    register(cmd) {
        this.commands.set(cmd.name.toLowerCase(), cmd);
        if (cmd.aliases) {
            cmd.aliases.forEach(alias => {
                this.aliases.set(alias.toLowerCase(), cmd.name.toLowerCase());
            });
        }
    }

    resolve(input) {
        const lower = input.toLowerCase();
        if (this.commands.has(lower)) return this.commands.get(lower);
        if (this.aliases.has(lower)) return this.commands.get(this.aliases.get(lower));
        return null;
    }

    getAll() {
        return Array.from(this.commands.values());
    }

    getCommandNames() {
        const names = [];
        this.commands.forEach((cmd, key) => names.push(key));
        this.aliases.forEach((target, alias) => names.push(alias));
        return names;
    }
}

module.exports = CommandRegistry;
