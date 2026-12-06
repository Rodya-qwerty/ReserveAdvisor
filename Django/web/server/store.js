exports.AppError = class extends Error { constructor(status,message){super(message);this.status=status;} };
